use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex,
        atomic::{AtomicI64, AtomicUsize, Ordering},
    },
};

use serde_json::json;
use skriuw_domain::{
    NodePlacement, ReplicatedWorkspaceOperation, SealedContent, SealedTransport,
    SyncAcceptedOperation, SyncOperationPayload, SyncPullResponse, SyncPushRequest,
    SyncPushResponse, WORKSPACE_SYNC_PROTOCOL_VERSION, WorkspaceCheckpoint,
    WorkspaceEncryptionMarker, WorkspaceImage, WorkspaceOperation, WorkspaceOperationEnvelope,
    content_digest,
};
use skriuw_storage::{HistoryProvenance, HistoryQueue};
use skriuw_sync::{SyncAssetStore, SyncCancellation, SyncClock, SyncTransport, TransportError};

/// Every history row on a device that was written for a body another device
/// outranked, read through the history queue port so the assertion does not
/// depend on the table layout. Claiming leases the rows; call it once per
/// device at the end of a scenario.
pub fn superseded_history(queue: &dyn HistoryQueue) -> Vec<(String, String)> {
    let mut rows = Vec::new();
    while let Some(item) = queue
        .claim_history_revision("scenario-history-probe", i64::MAX / 2, 60_000)
        .expect("claim history revision")
    {
        if item.provenance == HistoryProvenance::Superseded {
            rows.push((item.note_id, item.markdown));
        }
    }
    rows.sort();
    rows
}

/// In-memory stand-in for the workspace image blob store, keyed by content
/// hash so digest verification mirrors the production store.
#[derive(Default)]
pub struct FakeAssetStore {
    assets: Mutex<std::collections::HashMap<String, Vec<u8>>>,
    refuse_writes: std::sync::atomic::AtomicBool,
}

impl FakeAssetStore {
    #[must_use]
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub fn put(&self, bytes: &[u8]) -> String {
        let hash = content_digest(bytes);
        self.assets
            .lock()
            .expect("asset store")
            .insert(hash.clone(), bytes.to_vec());
        hash
    }

    /// Makes every later write fail, standing in for a full or unwritable
    /// local blob store.
    pub fn refuse_writes(&self) {
        self.refuse_writes.store(true, Ordering::SeqCst);
    }

    #[must_use]
    pub fn get(&self, content_hash: &str) -> Option<Vec<u8>> {
        self.assets
            .lock()
            .expect("asset store")
            .get(content_hash)
            .cloned()
    }
}

impl SyncAssetStore for FakeAssetStore {
    fn read_asset(&self, content_hash: &str, _mime_type: &str) -> Result<Option<Vec<u8>>, String> {
        Ok(self.get(content_hash))
    }

    fn store_asset(
        &self,
        content_hash: &str,
        _mime_type: &str,
        bytes: &[u8],
    ) -> Result<(), String> {
        if self.refuse_writes.load(Ordering::SeqCst) {
            return Err("the local blob store is not writable".into());
        }
        if content_digest(bytes) != content_hash {
            return Err("asset bytes do not match their declared content hash".into());
        }
        self.assets
            .lock()
            .expect("asset store")
            .insert(content_hash.to_string(), bytes.to_vec());
        Ok(())
    }
}

pub struct FakeClock {
    now_ms: AtomicI64,
}

impl FakeClock {
    #[must_use]
    pub fn at(now_ms: i64) -> Arc<Self> {
        Arc::new(Self {
            now_ms: AtomicI64::new(now_ms),
        })
    }

    pub fn advance(&self, delta_ms: i64) {
        self.now_ms.fetch_add(delta_ms, Ordering::SeqCst);
    }
}

impl SyncClock for FakeClock {
    fn now_ms(&self) -> i64 {
        self.now_ms.load(Ordering::SeqCst)
    }
}

/// In-memory stand-in for the workspace Durable Object: one ordered log,
/// idempotent push keyed by operation identity, conflict on identity reuse
/// with different content, and cursor-ordered pull.
pub struct FakeServer {
    workspace_id: String,
    chunks: Mutex<std::collections::HashMap<String, Vec<u8>>>,
    state: Mutex<Vec<ReplicatedWorkspaceOperation>>,
    checkpoints: Mutex<Vec<WorkspaceCheckpoint>>,
    device_cursors: Mutex<std::collections::HashMap<String, u64>>,
    compacted_through: AtomicI64,
    encryption: Mutex<Option<WorkspaceEncryptionMarker>>,
    raw_payloads: Mutex<std::collections::BTreeMap<u64, serde_json::Value>>,
    device_capabilities: Mutex<std::collections::HashMap<String, u16>>,
    worker_contract: Mutex<Option<u16>>,
}

impl FakeServer {
    #[must_use]
    pub fn new(workspace_id: &str) -> Arc<Self> {
        Arc::new(Self {
            workspace_id: workspace_id.into(),
            chunks: Mutex::new(std::collections::HashMap::new()),
            state: Mutex::new(Vec::new()),
            checkpoints: Mutex::new(Vec::new()),
            device_cursors: Mutex::new(std::collections::HashMap::new()),
            compacted_through: AtomicI64::new(0),
            encryption: Mutex::new(None),
            raw_payloads: Mutex::new(std::collections::BTreeMap::new()),
            device_capabilities: Mutex::new(std::collections::HashMap::new()),
            worker_contract: Mutex::new(Some(1)),
        })
    }

    /// Retires every log entry at or below `server_sequence`, like the
    /// service's retention pass: a pull whose cursor sits below the floor is
    /// answered with `log_truncated`, and identical re-pushes of retired
    /// operations are still accepted with their original sequence.
    pub fn compact_through(&self, server_sequence: u64) {
        self.compacted_through
            .fetch_max(server_sequence as i64, Ordering::SeqCst);
    }

    #[must_use]
    pub fn compacted_through(&self) -> u64 {
        self.compacted_through.load(Ordering::SeqCst) as u64
    }

    #[must_use]
    pub fn log_len(&self) -> usize {
        self.state.lock().expect("server state").len()
    }

    #[must_use]
    pub fn operation_ids(&self) -> Vec<String> {
        self.state
            .lock()
            .expect("server state")
            .iter()
            .map(|operation| operation.operation_id.clone())
            .collect()
    }

    pub fn has_chunk(&self, workspace_id: &str, digest: &str) -> Result<bool, TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        Ok(self
            .chunks
            .lock()
            .expect("chunk store")
            .contains_key(digest))
    }

    pub fn put_chunk(
        &self,
        workspace_id: &str,
        digest: &str,
        bytes: &[u8],
    ) -> Result<(), TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        if skriuw_domain::content_digest(bytes) != digest {
            return Err(TransportError::Validation(
                "chunk bytes do not match the requested digest".into(),
            ));
        }
        self.chunks
            .lock()
            .expect("chunk store")
            .insert(digest.to_string(), bytes.to_vec());
        Ok(())
    }

    pub fn get_chunk(&self, workspace_id: &str, digest: &str) -> Result<Vec<u8>, TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        self.chunks
            .lock()
            .expect("chunk store")
            .get(digest)
            .cloned()
            .ok_or_else(|| TransportError::Validation(format!("chunk {digest} is not stored")))
    }

    /// Everything the service could read: every stored payload and every
    /// stored chunk, as one lossy string a plaintext assertion can search.
    #[must_use]
    pub fn readable_state(&self) -> String {
        let payloads = serde_json::to_string(&*self.state.lock().expect("server state"))
            .expect("serialize server log");
        let checkpoints = serde_json::to_string(&*self.checkpoints.lock().expect("checkpoints"))
            .expect("serialize checkpoints");
        let chunks = self
            .chunks
            .lock()
            .expect("chunk store")
            .values()
            .map(|bytes| String::from_utf8_lossy(bytes).into_owned())
            .collect::<Vec<_>>()
            .join("\n");
        format!("{payloads}\n{checkpoints}\n{chunks}")
    }

    /// Flips one symbol of every sealed ciphertext on the log, standing in
    /// for a service that returns bytes it was not given.
    pub fn tamper_with_sealed_content(&self) {
        let mut log = self.state.lock().expect("server state");
        for entry in log.iter_mut() {
            let SyncOperationPayload::Sealed { operation, assets } = &entry.payload else {
                continue;
            };
            let Some(ciphertext) = operation.inline_ciphertext() else {
                continue;
            };
            let mut tampered = ciphertext.to_string();
            let first = if tampered.starts_with('A') { 'B' } else { 'A' };
            tampered.replace_range(0..1, &first.to_string());
            entry.payload = SyncOperationPayload::Sealed {
                operation: SealedContent {
                    transport: SealedTransport::Inline {
                        ciphertext: tampered,
                    },
                    ..operation.clone()
                },
                assets: assets.clone(),
            };
        }
        let mut chunks = self.chunks.lock().expect("chunk store");
        for bytes in chunks.values_mut() {
            if let Some(first) = bytes.first_mut() {
                *first ^= 0x01;
            }
        }
    }

    /// Appends an operation to the log exactly as given, bypassing every
    /// admission rule, standing in for a service that forges log entries.
    pub fn inject_operation(&self, device_id: &str, envelope: WorkspaceOperationEnvelope) {
        let mut log = self.state.lock().expect("server state");
        let server_sequence = log.len() as u64 + 1;
        log.push(ReplicatedWorkspaceOperation {
            operation_id: format!("forged-{server_sequence}"),
            device_id: device_id.into(),
            client_sequence: 1,
            base_server_sequence: 0,
            server_sequence,
            payload: SyncOperationPayload::Inline {
                operation: envelope,
                assets: Vec::new(),
            },
        });
    }

    /// Appends an operation whose payload is raw JSON, standing in for an
    /// operation a later release wrote. Pulls deliver it through the same JSON
    /// decoding a real transport applies to a response body.
    pub fn inject_raw(&self, device_id: &str, payload: serde_json::Value) {
        let mut log = self.state.lock().expect("server state");
        let server_sequence = log.len() as u64 + 1;
        log.push(ReplicatedWorkspaceOperation {
            operation_id: format!("raw-{server_sequence}"),
            device_id: device_id.into(),
            client_sequence: server_sequence,
            base_server_sequence: 0,
            server_sequence,
            payload: SyncOperationPayload::inline(rename_node("raw", "replaced on pull", 0)),
        });
        self.raw_payloads
            .lock()
            .expect("raw payloads")
            .insert(server_sequence, payload);
    }

    /// Reattributes every sealed operation on the log to another device,
    /// standing in for a service that moves a ciphertext to a different slot.
    pub fn reattribute_sealed_operations(&self, device_id: &str) {
        for entry in self.state.lock().expect("server state").iter_mut() {
            if entry.payload.is_sealed() {
                entry.device_id = device_id.into();
            }
        }
    }

    /// Replaces every checkpoint with an unsealed one over `archive`, standing
    /// in for a service that downgrades a sealed checkpoint it cannot read.
    pub fn forge_plaintext_checkpoint(
        &self,
        archive: &skriuw_domain::WorkspaceArchive,
        server_sequence: u64,
    ) {
        let (checkpoint, bytes) =
            WorkspaceCheckpoint::build(&self.workspace_id, server_sequence, 1, archive)
                .expect("build forged checkpoint");
        let mut chunks = self.chunks.lock().expect("chunk store");
        let mut offset = 0;
        for chunk in &checkpoint.content.chunks {
            let end = offset + chunk.byte_length as usize;
            chunks.insert(chunk.digest.clone(), bytes[offset..end].to_vec());
            offset = end;
        }
        let mut checkpoints = self.checkpoints.lock().expect("checkpoint store");
        checkpoints.clear();
        checkpoints.push(checkpoint);
    }

    /// Publishes a checkpoint over archive JSON exactly as given, standing in
    /// for a later release whose archive this build reads in part.
    pub fn publish_raw_checkpoint(
        &self,
        archive: &serde_json::Value,
        archive_version: u16,
        server_sequence: u64,
        created_at: i64,
    ) {
        let bytes = serde_json::to_vec(archive).expect("archive json");
        let content = skriuw_domain::ContentManifest::build(
            skriuw_domain::ContentManifestKind::Checkpoint,
            skriuw_domain::CHECKPOINT_CONTENT_MIME_TYPE,
            &bytes,
        )
        .expect("checkpoint manifest");
        let mut chunks = self.chunks.lock().expect("chunk store");
        let mut offset = 0;
        for chunk in &content.chunks {
            let end = offset + chunk.byte_length as usize;
            chunks.insert(chunk.digest.clone(), bytes[offset..end].to_vec());
            offset = end;
        }
        self.checkpoints
            .lock()
            .expect("checkpoint store")
            .push(WorkspaceCheckpoint {
                checkpoint_version: skriuw_domain::WORKSPACE_CHECKPOINT_VERSION,
                sync_protocol_version: skriuw_domain::WORKSPACE_SYNC_PROTOCOL_VERSION,
                archive_version,
                workspace_id: self.workspace_id.clone(),
                server_sequence,
                created_at,
                content,
                seal: None,
            });
    }

    #[must_use]
    pub fn checkpoint_count(&self) -> usize {
        self.checkpoints.lock().expect("checkpoint store").len()
    }

    #[must_use]
    pub fn encryption_marker(&self) -> Option<WorkspaceEncryptionMarker> {
        self.encryption.lock().expect("encryption marker").clone()
    }

    pub fn claim_encryption(&self, scheme: &str, key_id: &str) -> WorkspaceEncryptionMarker {
        let latest = self.log_len() as u64;
        let mut marker = self.encryption.lock().expect("encryption marker");
        marker
            .get_or_insert_with(|| WorkspaceEncryptionMarker {
                scheme: scheme.to_string(),
                key_id: key_id.to_string(),
                encrypted_from_server_sequence: latest,
                enabled_at: 1,
            })
            .clone()
    }

    /// Mirrors the service's once-written encryption marker: unsealed content
    /// is refused once it exists, sealed content under another key is refused
    /// always, and the first sealed content writes it.
    fn admit_seal_state(
        &self,
        seal: Option<(&str, Vec<&str>)>,
        latest_server_sequence: u64,
    ) -> Result<(), TransportError> {
        let mut marker = self.encryption.lock().expect("encryption marker");
        let Some((scheme, key_ids)) = seal else {
            if marker.is_some() {
                return Err(TransportError::Validation(
                    skriuw_sync::VALIDATION_DETAIL_WORKSPACE_ENCRYPTED.into(),
                ));
            }
            return Ok(());
        };
        let key_id = marker
            .as_ref()
            .map_or_else(|| key_ids[0].to_string(), |marker| marker.key_id.clone());
        if key_ids.iter().any(|candidate| *candidate != key_id) {
            return Err(TransportError::Validation(
                skriuw_sync::VALIDATION_DETAIL_WORKSPACE_ENCRYPTED.into(),
            ));
        }
        if marker.is_none() {
            *marker = Some(WorkspaceEncryptionMarker {
                scheme: scheme.to_string(),
                key_id,
                encrypted_from_server_sequence: latest_server_sequence,
                enabled_at: 1,
            });
        }
        Ok(())
    }

    #[must_use]
    pub fn stored_chunks(&self) -> usize {
        self.chunks.lock().expect("chunk store").len()
    }

    /// Simulates content that a bucket no longer holds, so a client must fail
    /// rather than apply an operation it cannot reconstruct.
    pub fn discard_chunks(&self) {
        self.chunks.lock().expect("chunk store").clear();
    }

    /// Simulates stored chunk bytes that no longer hash to their digest, so a
    /// client must fail digest verification rather than accept them.
    pub fn corrupt_chunks(&self) {
        for bytes in self.chunks.lock().expect("chunk store").values_mut() {
            if let Some(first) = bytes.first_mut() {
                *first ^= 0xff;
            }
        }
    }

    pub fn latest_checkpoint(
        &self,
        workspace_id: &str,
    ) -> Result<Option<WorkspaceCheckpoint>, TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        Ok(self
            .checkpoints
            .lock()
            .expect("checkpoint store")
            .iter()
            .max_by_key(|checkpoint| checkpoint.server_sequence)
            .cloned())
    }

    pub fn publish_checkpoint(
        &self,
        workspace_id: &str,
        checkpoint: &WorkspaceCheckpoint,
    ) -> Result<(), TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        checkpoint
            .validate()
            .map_err(|error| TransportError::Validation(error.to_string()))?;
        if checkpoint.server_sequence > self.log_len() as u64 {
            return Err(TransportError::Validation(
                "checkpoint sequence is ahead of the workspace".into(),
            ));
        }
        {
            let chunks = self.chunks.lock().expect("chunk store");
            if checkpoint
                .content
                .chunks
                .iter()
                .any(|chunk| !chunks.contains_key(&chunk.digest))
            {
                return Err(TransportError::Validation(
                    "checkpoint content is not stored".into(),
                ));
            }
        }
        self.admit_seal_state(
            checkpoint
                .seal
                .as_ref()
                .map(|seal| (seal.scheme.as_str(), vec![seal.key_id.as_str()])),
            self.log_len() as u64,
        )?;
        let mut checkpoints = self.checkpoints.lock().expect("checkpoint store");
        checkpoints.retain(|stored| stored.server_sequence != checkpoint.server_sequence);
        checkpoints.push(checkpoint.clone());
        Ok(())
    }

    #[must_use]
    pub fn latest_checkpoint_sequence(&self) -> Option<u64> {
        self.checkpoints
            .lock()
            .expect("checkpoint store")
            .iter()
            .map(|checkpoint| checkpoint.server_sequence)
            .max()
    }

    /// Simulates a checkpoint whose content the bucket no longer holds while
    /// the record itself stays discoverable.
    pub fn discard_checkpoint_chunks(&self) {
        let checkpoints = self.checkpoints.lock().expect("checkpoint store");
        let mut chunks = self.chunks.lock().expect("chunk store");
        for checkpoint in checkpoints.iter() {
            for chunk in &checkpoint.content.chunks {
                chunks.remove(&chunk.digest);
            }
        }
    }

    /// Stands for a Worker of another contract, or with `None` for one
    /// deployed before acknowledgements answered anything.
    pub fn set_worker_contract(&self, contract: Option<u16>) {
        *self.worker_contract.lock().expect("worker contract") = contract;
    }

    pub fn acknowledge(
        &self,
        workspace_id: &str,
        device_id: &str,
        server_sequence: u64,
        capability: u16,
    ) -> Result<skriuw_sync::AcknowledgementReceipt, TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        if server_sequence > self.log_len() as u64 {
            return Err(TransportError::Validation(
                "acknowledged sequence is ahead of the workspace".into(),
            ));
        }
        let mut cursors = self.device_cursors.lock().expect("device cursors");
        let cursor = cursors.entry(device_id.into()).or_insert(0);
        *cursor = (*cursor).max(server_sequence);
        let Some(contract) = *self.worker_contract.lock().expect("worker contract") else {
            return Ok(skriuw_sync::AcknowledgementReceipt::default());
        };
        let mut capabilities = self.device_capabilities.lock().expect("capabilities");
        capabilities.insert(device_id.into(), capability);
        let last_client_sequence = self
            .state
            .lock()
            .expect("server state")
            .iter()
            .filter(|entry| entry.device_id == device_id)
            .map(|entry| entry.client_sequence)
            .max()
            .unwrap_or(0);
        Ok(skriuw_sync::AcknowledgementReceipt {
            lowest_active_capability: capabilities.values().min().copied(),
            active_devices: u32::try_from(capabilities.len()).ok(),
            worker_contract: Some(contract),
            last_client_sequence: Some(last_client_sequence),
        })
    }

    /// Records an acknowledgement from a device that runs an older release.
    pub fn report_capability(&self, device_id: &str, capability: u16) {
        self.device_capabilities
            .lock()
            .expect("capabilities")
            .insert(device_id.into(), capability);
    }

    #[must_use]
    pub fn acknowledged_sequence(&self, device_id: &str) -> Option<u64> {
        self.device_cursors
            .lock()
            .expect("device cursors")
            .get(device_id)
            .copied()
    }

    pub fn push(
        &self,
        device_id: &str,
        workspace_id: &str,
        request: &SyncPushRequest,
    ) -> Result<SyncPushResponse, TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        for operation in &request.operations {
            let sealed =
                operation
                    .payload
                    .sealed_content()
                    .into_iter()
                    .flat_map(|(content, assets)| {
                        std::iter::once(content)
                            .chain(assets.iter())
                            .filter_map(SealedContent::manifest)
                    });
            let referenced = operation
                .payload
                .manifest()
                .into_iter()
                .chain(operation.payload.assets())
                .chain(sealed);
            for manifest in referenced {
                let chunks = self.chunks.lock().expect("chunk store");
                if manifest
                    .chunks
                    .iter()
                    .any(|chunk| !chunks.contains_key(&chunk.digest))
                {
                    return Err(TransportError::Validation(
                        "chunked content is not stored".into(),
                    ));
                }
            }
        }
        if request.device_id != device_id {
            return Err(TransportError::Validation(
                "device identity mismatch".into(),
            ));
        }
        request
            .validate()
            .map_err(|error| TransportError::Validation(error.to_string()))?;
        let mut log = self.state.lock().expect("server state");
        let mut accepted = Vec::with_capacity(request.operations.len());
        for operation in &request.operations {
            let payload = serde_json::to_string(&operation.payload).expect("serialize operation");
            let existing = log
                .iter()
                .find(|entry| entry.operation_id == operation.operation_id);
            if let Some(entry) = existing {
                let entry_payload =
                    serde_json::to_string(&entry.payload).expect("serialize operation");
                if entry.device_id != request.device_id
                    || entry.client_sequence != operation.client_sequence
                    || entry_payload != payload
                {
                    return Err(TransportError::Conflict(format!(
                        "operation {} was reused with different content",
                        operation.operation_id
                    )));
                }
                accepted.push(SyncAcceptedOperation {
                    operation_id: entry.operation_id.clone(),
                    client_sequence: entry.client_sequence,
                    server_sequence: entry.server_sequence,
                });
                continue;
            }
            if log.iter().any(|entry| {
                entry.device_id == request.device_id
                    && entry.client_sequence == operation.client_sequence
            }) {
                return Err(TransportError::Conflict(format!(
                    "client sequence {} was reused with a different operation",
                    operation.client_sequence
                )));
            }
            let expected = log
                .iter()
                .filter(|entry| entry.device_id == request.device_id)
                .map(|entry| entry.client_sequence)
                .max()
                .unwrap_or_default()
                + 1;
            if operation.client_sequence != expected {
                return Err(TransportError::Validation(format!(
                    "expected client sequence {expected}"
                )));
            }
            let seal = operation.payload.sealed_content().map(|(content, assets)| {
                (
                    content.scheme.as_str(),
                    std::iter::once(content)
                        .chain(assets.iter())
                        .map(|sealed| sealed.key_id.as_str())
                        .collect::<Vec<_>>(),
                )
            });
            self.admit_seal_state(seal, log.len() as u64)?;
            let server_sequence = log.len() as u64 + 1;
            log.push(ReplicatedWorkspaceOperation {
                operation_id: operation.operation_id.clone(),
                device_id: request.device_id.clone(),
                client_sequence: operation.client_sequence,
                base_server_sequence: operation.base_server_sequence,
                server_sequence,
                payload: operation.payload.clone(),
            });
            accepted.push(SyncAcceptedOperation {
                operation_id: operation.operation_id.clone(),
                client_sequence: operation.client_sequence,
                server_sequence,
            });
        }
        Ok(SyncPushResponse {
            sync_protocol_version: WORKSPACE_SYNC_PROTOCOL_VERSION,
            accepted,
            latest_server_sequence: log.len() as u64,
        })
    }

    pub fn pull(
        &self,
        workspace_id: &str,
        after_server_sequence: u64,
        limit: usize,
    ) -> Result<SyncPullResponse, TransportError> {
        if workspace_id != self.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        if after_server_sequence < self.compacted_through() {
            return Err(TransportError::LogTruncated);
        }
        let log = self.state.lock().expect("server state");
        let operations: Vec<_> = log
            .iter()
            .filter(|entry| entry.server_sequence > after_server_sequence)
            .take(limit)
            .cloned()
            .collect();
        let response = SyncPullResponse {
            sync_protocol_version: WORKSPACE_SYNC_PROTOCOL_VERSION,
            operations,
            latest_server_sequence: log.len() as u64,
        };
        let raw = self.raw_payloads.lock().expect("raw payloads");
        let carries_raw = response
            .operations
            .iter()
            .any(|entry| raw.contains_key(&entry.server_sequence));
        if !carries_raw {
            return Ok(response);
        }
        let mut body = serde_json::to_value(&response).expect("serialize pull response");
        for entry in body["operations"].as_array_mut().expect("operations") {
            let sequence = entry["serverSequence"].as_u64().expect("server sequence");
            if let Some(payload) = raw.get(&sequence) {
                entry["payload"] = payload.clone();
            }
        }
        serde_json::from_value(body).map_err(|error| {
            TransportError::Transient(format!("cloud response was invalid: {error}"))
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushFault {
    /// The server accepts the batch but the response is lost.
    DropResponse,
    Transient,
    AuthExpired,
    RateLimited(i64),
    /// The service rejects the batch as invalid with a stable answer.
    Rejected,
    /// The workspace's cloud storage is full.
    QuotaExceeded,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PullFault {
    Transient,
    AuthExpired,
    /// Deliver the page with its first operation missing.
    Gap,
    /// Deliver the page starting one operation before the requested cursor.
    Overlap,
    WrongProtocol,
    /// The page exceeded what the client buffers.
    TooLarge,
    /// Deliver the page normally; lets a later scripted fault land on the
    /// second page of one cycle.
    Pass,
}

pub type PushHook = Box<dyn Fn(&SyncCancellation) + Send + Sync>;
pub type PushCommittedHook = Box<dyn Fn() + Send + Sync>;

/// Deterministic per-device transport over one [`FakeServer`] with scripted
/// fault injection and call accounting for no-network-path assertions.
pub struct FakeTransport {
    server: Arc<FakeServer>,
    device_id: String,
    push_faults: Mutex<VecDeque<PushFault>>,
    pull_faults: Mutex<VecDeque<PullFault>>,
    checkpoint_fetch_faults: Mutex<VecDeque<TransportError>>,
    checkpoint_publish_faults: Mutex<VecDeque<TransportError>>,
    push_hook: Mutex<Option<PushHook>>,
    push_committed_hook: Mutex<Option<PushCommittedHook>>,
    pull_limits: Mutex<Vec<usize>>,
    pushed_requests: Mutex<Vec<SyncPushRequest>>,
    push_calls: AtomicUsize,
    pull_calls: AtomicUsize,
    checkpoint_fetch_calls: AtomicUsize,
    checkpoint_publish_calls: AtomicUsize,
    acknowledge_calls: AtomicUsize,
    encryption_reads: AtomicUsize,
    encryption_route_absent: std::sync::atomic::AtomicBool,
}

impl FakeTransport {
    #[must_use]
    pub fn new(server: &Arc<FakeServer>, device_id: &str) -> Arc<Self> {
        Arc::new(Self {
            server: Arc::clone(server),
            device_id: device_id.into(),
            push_faults: Mutex::new(VecDeque::new()),
            pull_faults: Mutex::new(VecDeque::new()),
            checkpoint_fetch_faults: Mutex::new(VecDeque::new()),
            checkpoint_publish_faults: Mutex::new(VecDeque::new()),
            push_hook: Mutex::new(None),
            push_committed_hook: Mutex::new(None),
            pull_limits: Mutex::new(Vec::new()),
            pushed_requests: Mutex::new(Vec::new()),
            push_calls: AtomicUsize::new(0),
            pull_calls: AtomicUsize::new(0),
            checkpoint_fetch_calls: AtomicUsize::new(0),
            checkpoint_publish_calls: AtomicUsize::new(0),
            acknowledge_calls: AtomicUsize::new(0),
            encryption_reads: AtomicUsize::new(0),
            encryption_route_absent: std::sync::atomic::AtomicBool::new(false),
        })
    }

    /// Stands in for a Skriuw cloud deployment that predates the workspace
    /// encryption route: every call to it reports the route as absent, the
    /// way an older Worker answers a path it does not recognize.
    pub fn serve_without_encryption_route(&self) {
        self.encryption_route_absent.store(true, Ordering::SeqCst);
    }

    pub fn script_push_fault(&self, fault: PushFault) {
        self.push_faults
            .lock()
            .expect("push faults")
            .push_back(fault);
    }

    pub fn script_pull_fault(&self, fault: PullFault) {
        self.pull_faults
            .lock()
            .expect("pull faults")
            .push_back(fault);
    }

    pub fn script_checkpoint_fetch_fault(&self, fault: TransportError) {
        self.checkpoint_fetch_faults
            .lock()
            .expect("checkpoint fetch faults")
            .push_back(fault);
    }

    pub fn script_checkpoint_publish_fault(&self, fault: TransportError) {
        self.checkpoint_publish_faults
            .lock()
            .expect("checkpoint publish faults")
            .push_back(fault);
    }

    /// Runs before every push reaches the server, with the cycle's
    /// cancellation so a scenario can hold the push open until it is
    /// interrupted.
    pub fn set_push_hook(&self, hook: PushHook) {
        *self.push_hook.lock().expect("push hook") = Some(hook);
    }

    /// Runs after the server accepted a push, like the service's
    /// `workspaceChanged` broadcast to the other devices.
    pub fn set_push_committed_hook(&self, hook: PushCommittedHook) {
        *self
            .push_committed_hook
            .lock()
            .expect("push committed hook") = Some(hook);
    }

    #[must_use]
    pub fn pull_limits(&self) -> Vec<usize> {
        self.pull_limits.lock().expect("pull limits").clone()
    }

    /// Every push body this device put on the wire, including ones the
    /// service refused, so a scenario can assert what left the device.
    #[must_use]
    pub fn pushed_requests(&self) -> Vec<SyncPushRequest> {
        self.pushed_requests
            .lock()
            .expect("pushed requests")
            .clone()
    }

    #[must_use]
    pub fn push_calls(&self) -> usize {
        self.push_calls.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn pull_calls(&self) -> usize {
        self.pull_calls.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn checkpoint_fetch_calls(&self) -> usize {
        self.checkpoint_fetch_calls.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn checkpoint_publish_calls(&self) -> usize {
        self.checkpoint_publish_calls.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn acknowledge_calls(&self) -> usize {
        self.acknowledge_calls.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn encryption_reads(&self) -> usize {
        self.encryption_reads.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn total_calls(&self) -> usize {
        self.push_calls()
            + self.pull_calls()
            + self.checkpoint_fetch_calls()
            + self.checkpoint_publish_calls()
            + self.acknowledge_calls()
    }
}

impl FakeTransport {
    fn ensure_live(&self, cancellation: &SyncCancellation) -> Result<(), TransportError> {
        if cancellation.is_cancelled() {
            return Err(TransportError::Cancelled);
        }
        Ok(())
    }
}

impl SyncTransport for FakeTransport {
    fn has_chunk(
        &self,
        workspace_id: &str,
        digest: &str,
        cancellation: &SyncCancellation,
    ) -> Result<bool, TransportError> {
        self.ensure_live(cancellation)?;
        self.server.has_chunk(workspace_id, digest)
    }

    fn put_chunk(
        &self,
        workspace_id: &str,
        digest: &str,
        bytes: &[u8],
        cancellation: &SyncCancellation,
    ) -> Result<(), TransportError> {
        self.ensure_live(cancellation)?;
        self.server.put_chunk(workspace_id, digest, bytes)
    }

    fn get_chunk(
        &self,
        workspace_id: &str,
        digest: &str,
        cancellation: &SyncCancellation,
    ) -> Result<Vec<u8>, TransportError> {
        self.ensure_live(cancellation)?;
        self.server.get_chunk(workspace_id, digest)
    }

    fn latest_checkpoint(
        &self,
        workspace_id: &str,
        cancellation: &SyncCancellation,
    ) -> Result<Option<WorkspaceCheckpoint>, TransportError> {
        self.checkpoint_fetch_calls.fetch_add(1, Ordering::SeqCst);
        self.ensure_live(cancellation)?;
        let fault = self
            .checkpoint_fetch_faults
            .lock()
            .expect("checkpoint fetch faults")
            .pop_front();
        if let Some(fault) = fault {
            return Err(fault);
        }
        self.server.latest_checkpoint(workspace_id)
    }

    fn publish_checkpoint(
        &self,
        workspace_id: &str,
        checkpoint: &WorkspaceCheckpoint,
        cancellation: &SyncCancellation,
    ) -> Result<(), TransportError> {
        self.checkpoint_publish_calls.fetch_add(1, Ordering::SeqCst);
        self.ensure_live(cancellation)?;
        let fault = self
            .checkpoint_publish_faults
            .lock()
            .expect("checkpoint publish faults")
            .pop_front();
        if let Some(fault) = fault {
            return Err(fault);
        }
        self.server.publish_checkpoint(workspace_id, checkpoint)
    }

    fn workspace_encryption(
        &self,
        workspace_id: &str,
        cancellation: &SyncCancellation,
    ) -> Result<Option<WorkspaceEncryptionMarker>, TransportError> {
        self.encryption_reads.fetch_add(1, Ordering::SeqCst);
        self.ensure_live(cancellation)?;
        if self.encryption_route_absent.load(Ordering::SeqCst) {
            return Err(TransportError::RouteUnavailable);
        }
        if workspace_id != self.server.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        Ok(self.server.encryption_marker())
    }

    fn claim_workspace_encryption(
        &self,
        workspace_id: &str,
        scheme: &str,
        key_id: &str,
        cancellation: &SyncCancellation,
    ) -> Result<WorkspaceEncryptionMarker, TransportError> {
        self.ensure_live(cancellation)?;
        if self.encryption_route_absent.load(Ordering::SeqCst) {
            return Err(TransportError::RouteUnavailable);
        }
        if workspace_id != self.server.workspace_id {
            return Err(TransportError::AuthorizationDenied);
        }
        Ok(self.server.claim_encryption(scheme, key_id))
    }

    fn acknowledge(
        &self,
        workspace_id: &str,
        device_id: &str,
        server_sequence: u64,
        cancellation: &SyncCancellation,
    ) -> Result<skriuw_sync::AcknowledgementReceipt, TransportError> {
        self.acknowledge_calls.fetch_add(1, Ordering::SeqCst);
        self.ensure_live(cancellation)?;
        if device_id != self.device_id {
            return Err(TransportError::Validation(
                "device identity mismatch".into(),
            ));
        }
        self.server.acknowledge(
            workspace_id,
            device_id,
            server_sequence,
            skriuw_domain::CLIENT_SYNC_CAPABILITY,
        )
    }

    fn push(
        &self,
        workspace_id: &str,
        request: &SyncPushRequest,
        cancellation: &SyncCancellation,
    ) -> Result<SyncPushResponse, TransportError> {
        self.push_calls.fetch_add(1, Ordering::SeqCst);
        if cancellation.is_cancelled() {
            return Err(TransportError::Cancelled);
        }
        if let Some(hook) = self.push_hook.lock().expect("push hook").as_ref() {
            hook(cancellation);
        }
        if cancellation.is_cancelled() {
            return Err(TransportError::Cancelled);
        }
        self.pushed_requests
            .lock()
            .expect("pushed requests")
            .push(request.clone());
        let fault = self.push_faults.lock().expect("push faults").pop_front();
        let result = match fault {
            Some(PushFault::DropResponse) => {
                self.server.push(&self.device_id, workspace_id, request)?;
                Err(TransportError::Transient("response was lost".into()))
            }
            Some(PushFault::Transient) => {
                Err(TransportError::Transient("network unreachable".into()))
            }
            Some(PushFault::AuthExpired) => Err(TransportError::AuthenticationRequired),
            Some(PushFault::RateLimited(retry_after_ms)) => Err(TransportError::RateLimited {
                retry_after_ms: Some(retry_after_ms),
            }),
            Some(PushFault::QuotaExceeded) => Err(TransportError::Validation(
                skriuw_sync::VALIDATION_DETAIL_QUOTA_EXCEEDED.into(),
            )),
            Some(PushFault::Rejected) => Err(TransportError::Validation("request_rejected".into())),
            None => self.server.push(&self.device_id, workspace_id, request),
        };
        if result.is_ok()
            && let Some(hook) = self
                .push_committed_hook
                .lock()
                .expect("push committed hook")
                .as_ref()
        {
            hook();
        }
        result
    }

    fn pull(
        &self,
        workspace_id: &str,
        after_server_sequence: u64,
        limit: usize,
        cancellation: &SyncCancellation,
    ) -> Result<SyncPullResponse, TransportError> {
        self.pull_calls.fetch_add(1, Ordering::SeqCst);
        self.pull_limits.lock().expect("pull limits").push(limit);
        if cancellation.is_cancelled() {
            return Err(TransportError::Cancelled);
        }
        let fault = self.pull_faults.lock().expect("pull faults").pop_front();
        match fault {
            Some(PullFault::TooLarge) => Err(TransportError::ResponseTooLarge),
            Some(PullFault::Pass) => self.server.pull(workspace_id, after_server_sequence, limit),
            Some(PullFault::Transient) => {
                Err(TransportError::Transient("network unreachable".into()))
            }
            Some(PullFault::AuthExpired) => Err(TransportError::AuthenticationRequired),
            Some(PullFault::Gap) => {
                let mut response = self
                    .server
                    .pull(workspace_id, after_server_sequence, limit)?;
                if !response.operations.is_empty() {
                    response.operations.remove(0);
                }
                Ok(response)
            }
            Some(PullFault::Overlap) => {
                self.server
                    .pull(workspace_id, after_server_sequence.saturating_sub(1), limit)
            }
            Some(PullFault::WrongProtocol) => {
                let mut response = self
                    .server
                    .pull(workspace_id, after_server_sequence, limit)?;
                response.sync_protocol_version = 99;
                Ok(response)
            }
            None => self.server.pull(workspace_id, after_server_sequence, limit),
        }
    }
}

/// The content digest of asset bytes, so a scenario can look an asset up in
/// the store the way the sync layer does.
#[must_use]
pub fn digest(bytes: &[u8]) -> String {
    content_digest(bytes)
}

#[must_use]
pub fn envelope(operation: WorkspaceOperation) -> WorkspaceOperationEnvelope {
    WorkspaceOperationEnvelope::v1(operation)
}

#[must_use]
pub fn create_note(id: &str, title: &str, at: i64) -> WorkspaceOperationEnvelope {
    envelope(WorkspaceOperation::CreateNote {
        id: id.into(),
        title: title.into(),
        placement: NodePlacement::last(None),
        document_json: json!({"type": "doc", "content": []}),
        markdown: title.into(),
        at,
    })
}

#[must_use]
pub fn create_folder(id: &str, title: &str, at: i64) -> WorkspaceOperationEnvelope {
    envelope(WorkspaceOperation::CreateFolder {
        id: id.into(),
        title: title.into(),
        placement: NodePlacement::last(None),
        at,
    })
}

#[must_use]
pub fn move_into(id: &str, parent_id: &str, at: i64) -> WorkspaceOperationEnvelope {
    envelope(WorkspaceOperation::MoveNode {
        id: id.into(),
        placement: NodePlacement::last(Some(parent_id.into())),
        at,
    })
}

#[must_use]
pub fn rename_node(id: &str, title: &str, at: i64) -> WorkspaceOperationEnvelope {
    envelope(WorkspaceOperation::RenameNode {
        id: id.into(),
        title: title.into(),
        at,
    })
}

#[must_use]
pub fn attach_image(
    image_id: &str,
    note_id: &str,
    bytes: &[u8],
    at: i64,
) -> WorkspaceOperationEnvelope {
    envelope(WorkspaceOperation::AttachImage {
        image: WorkspaceImage {
            id: image_id.into(),
            note_id: note_id.into(),
            content_hash: content_digest(bytes),
            mime_type: "image/png".into(),
            byte_size: bytes.len() as i64,
            width: Some(16),
            height: Some(16),
            created_at: at,
        },
    })
}

#[must_use]
pub fn save_document(
    id: &str,
    expected_revision: i64,
    markdown: &str,
    at: i64,
) -> WorkspaceOperationEnvelope {
    envelope(WorkspaceOperation::SaveDocument {
        note_id: id.into(),
        document_json: json!({"type": "doc", "content": []}),
        markdown: markdown.into(),
        word_count: markdown.split_whitespace().count() as i64,
        expected_revision,
        at,
    })
}

#[must_use]
pub fn save_large_document(
    id: &str,
    expected_revision: i64,
    markdown_bytes: usize,
    at: i64,
) -> WorkspaceOperationEnvelope {
    let markdown = "x".repeat(markdown_bytes);
    envelope(WorkspaceOperation::SaveDocument {
        note_id: id.into(),
        document_json: json!({"type": "doc", "content": []}),
        markdown: markdown.clone(),
        word_count: 1,
        expected_revision,
        at,
    })
}
