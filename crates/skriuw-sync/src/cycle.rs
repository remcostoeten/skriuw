use serde::{Deserialize, Serialize};
use skriuw_domain::{
    MAX_SYNC_BATCH_OPERATIONS, MAX_SYNC_PULL_OPERATIONS, ReplicatedWorkspaceOperation,
    SyncPullResponse, WORKSPACE_ARCHIVE_VERSION, WORKSPACE_SYNC_PROTOCOL_VERSION,
    WorkspaceEncryptionMarker, WorkspaceOperation, carried_document,
};
use skriuw_storage::{
    Diagnostic, DiagnosticCategory, DiagnosticContext, RemoteSyncApplyOutcome, StorageError,
    SyncConnection, WorkspaceSyncQueue,
};

use crate::{
    backoff::{SyncBackoff, SyncBackoffConfig},
    checkpoint::{
        CheckpointHydration, hydrate_from_latest_checkpoint, rehydrate_from_latest_checkpoint,
    },
    content::{
        SyncAssetStore, externalize_asset_content, externalize_oversized_operations,
        resolve_asset_content, resolve_chunked_operations,
    },
    http::{VALIDATION_DETAIL_QUOTA_EXCEEDED, VALIDATION_DETAIL_WORKSPACE_ENCRYPTED},
    seal::{OpenFailure, WorkspaceSealer},
    transport::{SyncCancellation, SyncClock, SyncTransport, TransportError},
};

pub const BLOCKED_REASON_AUTHORIZATION_DENIED: &str = "authorization_denied";
pub const BLOCKED_REASON_REJECTED_BATCH: &str = "rejected_batch";
/// The cloud storage of this workspace is full. Nothing is parked or dropped:
/// the batch stays queued and uploads once retention frees space.
pub const BLOCKED_REASON_QUOTA_EXCEEDED: &str = "quota_exceeded";
pub const BLOCKED_REASON_PUSH_CONFLICT: &str = "push_conflict";
pub const BLOCKED_REASON_PROTOCOL_MISMATCH: &str = "protocol_mismatch";
pub const BLOCKED_REASON_REJECTED_ACKNOWLEDGEMENT: &str = "rejected_acknowledgement";
pub const BLOCKED_REASON_STORAGE_FAILURE: &str = "storage_failure";
pub const BLOCKED_REASON_REJECTED_CHECKPOINT: &str = "rejected_checkpoint";
pub const BLOCKED_REASON_REJECTED_PULL: &str = "rejected_pull";
pub const BLOCKED_REASON_RESTORED_BACKUP_WAITING: &str = "restored_backup_waiting";
pub const BLOCKED_REASON_LOG_TRUNCATED: &str = "log_truncated";
pub const BLOCKED_REASON_LOG_TRUNCATED_WITHOUT_CHECKPOINT: &str =
    "log_truncated_without_checkpoint";
/// Unresolved parked operations keep the device out of `upToDate`; the reason
/// names the parked rows when they do not all share one durable reason code.
pub const BLOCKED_REASON_BLOCKED_OPERATIONS: &str = "blocked_operations";
/// The cloud holds sealed content this device has no key for. Only entering
/// the workspace recovery code clears it; retrying cannot.
pub const BLOCKED_REASON_ENCRYPTION_KEY_REQUIRED: &str = "encryption_key_required";
/// Sealed content arrived that this device's key cannot open: a different
/// recovery code, or bytes that changed after they were sealed. Neither is
/// transient, so the cycle parks with the reason instead of retrying.
pub const BLOCKED_REASON_SEALED_CONTENT_UNREADABLE: &str = "sealed_content_unreadable";
/// The cloud returned plaintext where this device's encryption floor requires
/// sealed content: an unsealed operation above the floor, or an unsealed
/// checkpoint once the device holds the key. Applying it would let the
/// service write into an encrypted workspace, so nothing applies.
pub const BLOCKED_REASON_ENCRYPTION_DOWNGRADE_REFUSED: &str = "encryption_downgrade_refused";
/// The cloud is older than this app: it does not serve the workspace
/// encryption record, so this device cannot establish which key the workspace
/// replicates under. A device that holds a key stops here rather than upload
/// content the workspace may refuse or the other devices could not open.
pub const BLOCKED_REASON_SERVER_TOO_OLD: &str = "server_too_old";

/// Durable per-operation blocked reason recorded in storage when an
/// operation's declared asset bytes are absent locally at push time. The
/// cycle keeps pushing everything else; the blocked record stays visible
/// through `WorkspaceSyncQueue::blocked_sync_operations`.
pub const BLOCKED_OPERATION_REASON_ASSET_CONTENT_MISSING: &str = "asset_content_missing";
/// Durable per-operation blocked reason for a batch the service rejected as
/// invalid three times in a row with the same answer.
pub const BLOCKED_OPERATION_REASON_CLOUD_REJECTED: &str = "cloud_rejected";

pub const MAX_BLOCKED_DETAIL_CHARS: usize = 1_024;
pub const CONSECUTIVE_REJECTIONS_BEFORE_PARKING: u32 = 3;
pub const PULL_APPLY_SUB_BATCH_OPERATIONS: usize = 32;
pub const FULL_CHANGE_NOTE_THRESHOLD: usize = 256;
/// How long an unchanged cursor goes without being acknowledged again. The
/// service expires a device cursor that has not been acknowledged for 30 days
/// and then compacts past it, so a quiet device still refreshes it hourly.
pub const ACKNOWLEDGEMENT_REFRESH_MS: i64 = 60 * 60 * 1_000;

/// Narrow status projection consumed by the runtime and UI. The UI may render
/// this and request connect, disconnect, retry, or refresh; retry and cursor
/// logic stay inside the coordinator.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "state",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum SyncStatus {
    LocalOnly,
    Connecting,
    Rehydrating,
    UpToDate,
    Pending,
    Offline,
    AuthenticationRequired,
    Retrying {
        next_attempt_at: i64,
    },
    Blocked {
        reason: String,
        detail: Option<String>,
    },
}

impl SyncStatus {
    #[must_use]
    pub fn blocked(reason: &str, detail: impl AsRef<str>) -> Self {
        Self::Blocked {
            reason: reason.into(),
            detail: Some(bounded_detail(detail.as_ref())),
        }
    }

    #[must_use]
    pub fn blocked_without_detail(reason: &str) -> Self {
        Self::Blocked {
            reason: reason.into(),
            detail: None,
        }
    }
}

/// What a cycle changed in canonical state, so the renderer can reconcile
/// only the affected notes. Document operations contribute note ids; any
/// other applied operation marks the structure changed; hydration,
/// rehydration, or more than [`FULL_CHANGE_NOTE_THRESHOLD`] notes demand a
/// full snapshot.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteChangeSet {
    pub note_ids: Vec<String>,
    pub structure_changed: bool,
    pub full: bool,
    /// What peers can read, the Worker's contract or the number of deferred
    /// operations changed. The renderer reads the capability view again.
    #[serde(default)]
    pub capability_changed: bool,
    /// A calendar or event changed. The renderer reads its loaded ranges
    /// again and never the whole snapshot for it.
    #[serde(default)]
    pub calendar_changed: bool,
}

impl RemoteChangeSet {
    #[must_use]
    pub fn is_empty(&self) -> bool {
        !self.full
            && !self.structure_changed
            && self.note_ids.is_empty()
            && !self.capability_changed
            && !self.calendar_changed
    }

    pub fn mark_full(&mut self) {
        self.full = true;
        self.note_ids.clear();
    }

    pub fn record(&mut self, operation: &WorkspaceOperation) {
        match operation {
            WorkspaceOperation::SaveDocument { note_id, .. }
            | WorkspaceOperation::SaveSealedDocument { note_id, .. } => self.record_note(note_id),
            WorkspaceOperation::CreateNote { id, .. } => {
                self.record_note(id);
                self.structure_changed = true;
            }
            WorkspaceOperation::CreateCalendar(_)
            | WorkspaceOperation::UpdateCalendar(_)
            | WorkspaceOperation::DeleteCalendar(_)
            | WorkspaceOperation::CreateCalendarEvent(_)
            | WorkspaceOperation::ImportCalendarEvents(_)
            | WorkspaceOperation::UpdateCalendarEvent(_)
            | WorkspaceOperation::DeleteCalendarEvent(_)
            | WorkspaceOperation::SplitCalendarSeries(_) => self.calendar_changed = true,
            _ => {
                if let Some(document) = carried_document(operation) {
                    self.record_note(&document.note_id);
                }
                self.structure_changed = true;
            }
        }
    }

    fn record_note(&mut self, note_id: &str) {
        if self.full {
            return;
        }
        if !self.note_ids.iter().any(|known| known == note_id) {
            self.note_ids.push(note_id.to_string());
        }
        if self.note_ids.len() > FULL_CHANGE_NOTE_THRESHOLD {
            self.mark_full();
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncCycleConfig {
    pub worker_id: String,
    pub lease_ms: i64,
    pub push_batch_limit: usize,
    pub pull_batch_limit: usize,
    pub max_push_batches_per_cycle: usize,
    pub max_pull_pages_per_cycle: usize,
    pub blocked_retry_delay_ms: i64,
    /// The newest archive version this build reads whole. A device that holds
    /// a later checkpoint in part rebuilds once this reaches its version.
    pub readable_archive_version: u16,
}

impl Default for SyncCycleConfig {
    fn default() -> Self {
        Self {
            worker_id: "sync-coordinator".into(),
            lease_ms: 30_000,
            push_batch_limit: MAX_SYNC_BATCH_OPERATIONS,
            pull_batch_limit: MAX_SYNC_PULL_OPERATIONS,
            max_push_batches_per_cycle: 16,
            max_pull_pages_per_cycle: 16,
            blocked_retry_delay_ms: 10 * 60 * 1_000,
            readable_archive_version: WORKSPACE_ARCHIVE_VERSION,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RejectionTracker {
    operation_ids: Vec<String>,
    detail: String,
    count: u32,
}

/// An encryption record this session already matched against the device's
/// key. The service writes the record once, so while the workspace and the
/// key stay the same the answer cannot change.
#[derive(Debug, Clone, PartialEq, Eq)]
struct ConfirmedEncryption {
    workspace_id: String,
    key_id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct SentAcknowledgement {
    workspace_id: String,
    device_id: String,
    server_sequence: u64,
    sent_at_ms: i64,
}

/// Per-session memory the cycle carries between runs: the backoff, the pull
/// page size reduced after an oversized response, the run of identical
/// rejections for the claimed batch, a rehydration the previous cycle
/// requested, the encryption record already matched, and the last cursor
/// acknowledged. Everything durable stays in the queue; this state only
/// shapes the next attempt and is rebuilt from scratch after a restart.
#[derive(Debug, Clone)]
pub struct SyncCycleState {
    pub backoff: SyncBackoff,
    reduced_pull_batch_limit: Option<usize>,
    rejection: Option<RejectionTracker>,
    acknowledgement_rejections: u32,
    rehydration_requested: bool,
    replay_attempted: bool,
    confirmed_encryption: Option<ConfirmedEncryption>,
    sent_acknowledgement: Option<SentAcknowledgement>,
}

impl SyncCycleState {
    #[must_use]
    pub fn new(backoff: SyncBackoffConfig) -> Self {
        Self::with_backoff(SyncBackoff::new(backoff))
    }

    #[must_use]
    pub fn with_backoff(backoff: SyncBackoff) -> Self {
        Self {
            backoff,
            reduced_pull_batch_limit: None,
            rejection: None,
            acknowledgement_rejections: 0,
            rehydration_requested: false,
            replay_attempted: false,
            confirmed_encryption: None,
            sent_acknowledgement: None,
        }
    }

    #[must_use]
    pub fn rehydration_requested(&self) -> bool {
        self.rehydration_requested
    }

    /// Makes the next cycle that uploads read the cloud's encryption record
    /// again instead of trusting the match this session already made.
    pub fn forget_encryption_record(&mut self) {
        self.confirmed_encryption = None;
    }

    fn encryption_confirmed(&self, workspace_id: &str, sealer: Option<&WorkspaceSealer>) -> bool {
        match (&self.confirmed_encryption, sealer) {
            (Some(confirmed), Some(sealer)) => {
                confirmed.workspace_id == workspace_id && confirmed.key_id == sealer.key_id()
            }
            _ => false,
        }
    }

    fn acknowledgement_due(&self, connection: &SyncConnection, now_ms: i64) -> bool {
        match &self.sent_acknowledgement {
            Some(sent) => {
                sent.workspace_id != connection.workspace_id
                    || sent.device_id != connection.device_id
                    || sent.server_sequence != connection.observed_server_sequence
                    || now_ms.saturating_sub(sent.sent_at_ms) >= ACKNOWLEDGEMENT_REFRESH_MS
            }
            None => true,
        }
    }

    #[must_use]
    pub fn pull_batch_limit(&self, config: &SyncCycleConfig) -> usize {
        self.reduced_pull_batch_limit
            .unwrap_or(config.pull_batch_limit)
            .clamp(1, config.pull_batch_limit)
    }

    fn shrink_pull_batch_limit(&mut self, config: &SyncCycleConfig) {
        let current = self.pull_batch_limit(config);
        self.reduced_pull_batch_limit = Some((current / 2).max(1));
    }

    fn restore_pull_batch_limit(&mut self) {
        self.reduced_pull_batch_limit = None;
    }

    fn record_rejection(&mut self, operation_ids: &[String], detail: &str) -> u32 {
        let count = match &self.rejection {
            Some(previous)
                if previous.operation_ids == operation_ids && previous.detail == detail =>
            {
                previous.count + 1
            }
            _ => 1,
        };
        self.rejection = Some(RejectionTracker {
            operation_ids: operation_ids.to_vec(),
            detail: detail.to_string(),
            count,
        });
        count
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncCycleOutcome {
    pub status: SyncStatus,
    pub retry_at_ms: Option<i64>,
    /// What this cycle changed in canonical state. Local echoes and
    /// duplicates contribute nothing.
    pub changes: RemoteChangeSet,
}

impl SyncCycleOutcome {
    pub(crate) fn settled(status: SyncStatus) -> Self {
        Self {
            status,
            retry_at_ms: None,
            changes: RemoteChangeSet::default(),
        }
    }

    pub(crate) fn retry(status: SyncStatus, retry_at_ms: i64) -> Self {
        Self {
            status,
            retry_at_ms: Some(retry_at_ms),
            changes: RemoteChangeSet::default(),
        }
    }

    #[must_use]
    pub fn workspace_changed(&self) -> bool {
        !self.changes.is_empty()
    }
}

/// One deterministic push-then-pull pass over the durable queue. Every
/// SQLite transaction is committed before a network call starts and every
/// network result is written back through the `WorkspaceSyncQueue` port, so
/// interrupting the process at any point leaves resumable durable state.
pub fn run_sync_cycle(
    queue: &dyn WorkspaceSyncQueue,
    transport: &dyn SyncTransport,
    assets: &dyn SyncAssetStore,
    clock: &dyn SyncClock,
    cancellation: &SyncCancellation,
    state: &mut SyncCycleState,
    config: &SyncCycleConfig,
) -> SyncCycleOutcome {
    let mut cycle = Cycle {
        queue,
        transport,
        assets,
        clock,
        cancellation,
        state,
        config,
        sealer: None,
        changes: RemoteChangeSet::default(),
    };
    let mut outcome = cycle.run();
    outcome.changes = cycle.changes;
    outcome
}

struct Cycle<'a> {
    queue: &'a dyn WorkspaceSyncQueue,
    transport: &'a dyn SyncTransport,
    assets: &'a dyn SyncAssetStore,
    clock: &'a dyn SyncClock,
    cancellation: &'a SyncCancellation,
    state: &'a mut SyncCycleState,
    config: &'a SyncCycleConfig,
    sealer: Option<WorkspaceSealer>,
    changes: RemoteChangeSet,
}

enum PushFailure {
    Return(SyncCycleOutcome),
    Continue,
    Defer(SyncCycleOutcome),
}

enum PullPage {
    Applied,
    Drained,
}

impl Cycle<'_> {
    fn run(&mut self) -> SyncCycleOutcome {
        let connection = match self.queue.sync_connection() {
            Ok(Some(connection)) => connection,
            Ok(None) => return SyncCycleOutcome::settled(SyncStatus::LocalOnly),
            Err(error) => return self.storage_failure(&error),
        };
        match self.queue.workspace_seal() {
            Ok(Some(seal)) => match WorkspaceSealer::from_seal(&connection.workspace_id, &seal) {
                Ok(sealer) => self.sealer = Some(sealer),
                Err(error) => return self.encryption_key_required(&error.to_string()),
            },
            Ok(None) => self.sealer = None,
            Err(error) => return self.storage_failure(&error),
        }
        let hydration = CheckpointHydration {
            queue: self.queue,
            transport: self.transport,
            clock: self.clock,
            cancellation: self.cancellation,
            config: self.config,
            connection: &connection,
            sealer: self.sealer.as_ref(),
        };
        if self.state.rehydration_requested {
            self.state.rehydration_requested = false;
            if let Err(outcome) =
                rehydrate_from_latest_checkpoint(&hydration, &mut self.state.backoff)
            {
                return outcome;
            }
            self.changes.mark_full();
        } else if !connection.restored && is_hydration_candidate(&connection) {
            match self.queue.has_pending_sync_operations() {
                Ok(true) => {}
                Ok(false) => {
                    match hydrate_from_latest_checkpoint(&hydration, &mut self.state.backoff) {
                        Ok(true) => self.changes.mark_full(),
                        Ok(false) => {}
                        Err(outcome) => return outcome,
                    }
                }
                Err(error) => return self.storage_failure(&error),
            }
        }

        let partial_now_readable = connection
            .archive_incomplete
            .is_some_and(|version| version <= self.config.readable_archive_version);
        if !partial_now_readable
            && !self.state.replay_attempted
            && let Err(outcome) = self.replay_deferred()
        {
            return outcome;
        }

        let (mut deferred, more_push_pending) = if connection.restored {
            (None, false)
        } else {
            match self.upload(&connection.workspace_id) {
                Ok(result) => result,
                Err(outcome) => return outcome,
            }
        };
        let more_pull_pending = match self.pull_phase() {
            Ok(more) => more,
            Err(outcome) => return outcome,
        };
        if more_push_pending || more_pull_pending {
            return SyncCycleOutcome::retry(SyncStatus::Pending, self.clock.now_ms());
        }
        if partial_now_readable {
            match self.queue.has_pending_sync_operations() {
                Ok(true) => {}
                Ok(false) => {
                    self.state.rehydration_requested = true;
                    return SyncCycleOutcome::retry(SyncStatus::Rehydrating, self.clock.now_ms());
                }
                Err(error) => return self.storage_failure(&error),
            }
        }

        let connection = match self.queue.sync_connection() {
            Ok(Some(connection)) => connection,
            Ok(None) => return SyncCycleOutcome::settled(SyncStatus::LocalOnly),
            Err(error) => return self.storage_failure(&error),
        };
        let now = self.clock.now_ms();
        let mut server_last = None;
        if connection.observed_server_sequence > 0
            && (connection.restored || self.state.acknowledgement_due(&connection, now))
        {
            let receipt = match self.transport.acknowledge(
                &connection.workspace_id,
                &connection.device_id,
                connection.observed_server_sequence,
                self.cancellation,
            ) {
                Ok(receipt) => receipt,
                Err(error) => {
                    self.state.sent_acknowledgement = None;
                    return self.acknowledge_failure(&error);
                }
            };
            server_last = receipt.last_client_sequence;
            match self.queue.record_peer_capability(
                receipt.lowest_active_capability,
                receipt.worker_contract,
                now,
            ) {
                Ok(changed) => self.changes.capability_changed |= changed,
                Err(error) => return self.storage_failure(&error),
            }
            self.state.sent_acknowledgement = Some(SentAcknowledgement {
                workspace_id: connection.workspace_id.clone(),
                device_id: connection.device_id.clone(),
                server_sequence: connection.observed_server_sequence,
                sent_at_ms: now,
            });
        }
        if connection.restored {
            match self.queue.finish_restore(server_last) {
                Ok(true) => {}
                Ok(false) => {
                    return SyncCycleOutcome::retry(
                        SyncStatus::blocked(
                            BLOCKED_REASON_RESTORED_BACKUP_WAITING,
                            "the restored backup is older than the cloud's log; uploads wait until the cloud reports the last change it has from this device",
                        ),
                        now.saturating_add(self.config.blocked_retry_delay_ms),
                    );
                }
                Err(error) => return self.storage_failure(&error),
            }
            let more_push_pending;
            (deferred, more_push_pending) = match self.upload(&connection.workspace_id) {
                Ok(result) => result,
                Err(outcome) => return outcome,
            };
            if more_push_pending {
                return SyncCycleOutcome::retry(SyncStatus::Pending, now);
            }
        }
        if let Some(deferred) = deferred {
            return deferred;
        }
        self.settle()
    }

    fn upload(
        &mut self,
        workspace_id: &str,
    ) -> Result<(Option<SyncCycleOutcome>, bool), SyncCycleOutcome> {
        self.require_matching_seal_state(workspace_id)?;
        self.push_phase()
    }

    /// Nothing leaves this device until the cloud's encryption record agrees
    /// with the key the device holds: a keyless device never uploads
    /// plaintext into an encrypted workspace, and a device holding another
    /// key never uploads content the other devices could not open. Only a
    /// record that names this device's key is remembered, because the
    /// service never rewrites it; an absent record is read again before every
    /// upload, since another device can create it at any moment.
    fn require_matching_seal_state(&mut self, workspace_id: &str) -> Result<(), SyncCycleOutcome> {
        match self.queue.has_pending_sync_operations() {
            Ok(false) => return Ok(()),
            Ok(true) => {}
            Err(error) => return Err(self.storage_failure(&error)),
        }
        if self
            .state
            .encryption_confirmed(workspace_id, self.sealer.as_ref())
        {
            return Ok(());
        }
        self.state.forget_encryption_record();
        let marker = match self
            .transport
            .workspace_encryption(workspace_id, self.cancellation)
        {
            Ok(marker) => marker,
            Err(TransportError::RouteUnavailable) => return self.without_encryption_record(),
            Err(error) => return Err(self.pull_failure(&error)),
        };
        if let Some((reason, detail)) = encryption_mismatch(self.sealer.as_ref(), marker.as_ref()) {
            return Err(self.parked_for_encryption(reason, &detail));
        }
        if let (Some(marker), Some(_)) = (marker, &self.sealer) {
            self.state.confirmed_encryption = Some(ConfirmedEncryption {
                workspace_id: workspace_id.to_string(),
                key_id: marker.key_id,
            });
        }
        Ok(())
    }

    /// A cloud that does not serve the encryption record predates encryption
    /// entirely, and the record and the operation log live in the same
    /// service: a device that has never held a key for this workspace
    /// therefore keeps replicating in the clear exactly as it did before the
    /// route existed, instead of parking on an outage it cannot act on. A
    /// device that does hold a key stops instead — it cannot establish that
    /// the workspace is unencrypted, and plaintext from it would be a
    /// downgrade.
    fn without_encryption_record(&self) -> Result<(), SyncCycleOutcome> {
        if self.sealer.is_none() {
            return Ok(());
        }
        Err(self.parked_for_encryption(
            BLOCKED_REASON_SERVER_TOO_OLD,
            "this Skriuw cloud server is older than this app and cannot confirm the workspace encryption key; nothing was uploaded",
        ))
    }

    fn push_phase(&mut self) -> Result<(Option<SyncCycleOutcome>, bool), SyncCycleOutcome> {
        let asset_available = |content_hash: &str, mime_type: &str| {
            self.assets
                .read_asset(content_hash, mime_type)
                .is_ok_and(|bytes| bytes.is_some())
        };
        if let Err(error) = self
            .queue
            .requeue_blocked_sync_operations_with_assets(self.clock.now_ms(), &asset_available)
        {
            return Err(self.storage_failure(&error));
        }

        let mut pushed_batches = 0;
        while pushed_batches < self.config.max_push_batches_per_cycle {
            if self.cancellation.is_cancelled() {
                return Err(SyncCycleOutcome::retry(
                    SyncStatus::Pending,
                    self.clock.now_ms(),
                ));
            }
            let claim = self.queue.claim_sync_operations(
                &self.config.worker_id,
                self.clock.now_ms(),
                self.config.lease_ms,
                self.config.push_batch_limit,
            );
            let batch = match claim {
                Ok(Some(batch)) => batch,
                Ok(None) => break,
                Err(error) => return Err(self.storage_failure(&error)),
            };
            let operation_ids = batch
                .request
                .operations
                .iter()
                .map(|operation| operation.operation_id.clone())
                .collect::<Vec<_>>();
            let mut request = batch.request.clone();
            let prepared = if self.cancellation.is_cancelled() {
                Err(TransportError::Cancelled)
            } else if let Some(sealer) = &self.sealer {
                sealer.seal_push_batch(self.transport, self.assets, &mut request, self.cancellation)
            } else {
                externalize_oversized_operations(
                    self.transport,
                    &batch.workspace_id,
                    &mut request,
                    self.cancellation,
                )
                .and_then(|_| {
                    externalize_asset_content(
                        self.transport,
                        self.assets,
                        &batch.workspace_id,
                        &mut request,
                        self.cancellation,
                    )
                })
            };
            let result = match prepared {
                Ok(preparation) if !preparation.missing.is_empty() => {
                    match self.park_claimed(
                        &preparation.missing,
                        BLOCKED_OPERATION_REASON_ASSET_CONTENT_MISSING,
                    ) {
                        Ok(()) => {
                            pushed_batches += 1;
                            continue;
                        }
                        Err(StorageError::ReleaseRequired(reason)) => {
                            let outcome = self.release_blocked(
                                &operation_ids,
                                BLOCKED_REASON_REJECTED_BATCH,
                                &format!("asset content is missing locally; {reason}"),
                            );
                            return Ok((Some(outcome), false));
                        }
                        Err(error) => return Err(self.storage_failure(&error)),
                    }
                }
                Ok(_) => self
                    .transport
                    .push(&batch.workspace_id, &request, self.cancellation),
                Err(error) => Err(error),
            };
            match result {
                Ok(response)
                    if response.sync_protocol_version != WORKSPACE_SYNC_PROTOCOL_VERSION =>
                {
                    let error = TransportError::UnsupportedProtocol(response.sync_protocol_version);
                    return match self.push_failure(&operation_ids, &error) {
                        PushFailure::Return(outcome) => Err(outcome),
                        PushFailure::Continue => Ok((None, false)),
                        PushFailure::Defer(outcome) => Ok((Some(outcome), false)),
                    };
                }
                Ok(response) => {
                    match self
                        .queue
                        .acknowledge_sync_operations(&self.config.worker_id, &response.accepted)
                    {
                        Ok(()) => {
                            self.state.backoff.reset();
                            self.state.acknowledgement_rejections = 0;
                            self.state.rejection = None;
                            pushed_batches += 1;
                            if pushed_batches == self.config.max_push_batches_per_cycle {
                                return Ok((None, true));
                            }
                        }
                        Err(error) => {
                            let outcome = self.acknowledgement_rejected(&operation_ids, &error);
                            return Ok((Some(outcome), false));
                        }
                    }
                }
                Err(error) => match self.push_failure(&operation_ids, &error) {
                    PushFailure::Return(outcome) => return Err(outcome),
                    PushFailure::Continue => {
                        pushed_batches += 1;
                    }
                    PushFailure::Defer(outcome) => return Ok((Some(outcome), false)),
                },
            }
        }
        Ok((None, false))
    }

    fn park_claimed(&self, operation_ids: &[String], reason: &str) -> Result<(), StorageError> {
        self.queue
            .block_claimed_sync_operations(&self.config.worker_id, operation_ids, reason)
    }

    fn acknowledgement_rejected(
        &mut self,
        operation_ids: &[String],
        error: &StorageError,
    ) -> SyncCycleOutcome {
        self.state.acknowledgement_rejections =
            self.state.acknowledgement_rejections.saturating_add(1);
        let detail = format!("sync acknowledgement rejected: {error}");
        if self.state.acknowledgement_rejections < CONSECUTIVE_REJECTIONS_BEFORE_PARKING {
            let retry_at = self
                .clock
                .now_ms()
                .saturating_add(self.state.backoff.next_delay_ms(None));
            if let Err(error) = self.release_claim(
                operation_ids,
                retry_at,
                DiagnosticCategory::InvalidInput,
                &detail,
            ) {
                return self.storage_failure(&error);
            }
            return SyncCycleOutcome::retry(
                SyncStatus::Retrying {
                    next_attempt_at: retry_at,
                },
                retry_at,
            );
        }
        self.release_blocked(
            operation_ids,
            BLOCKED_REASON_REJECTED_ACKNOWLEDGEMENT,
            &detail,
        )
    }

    fn push_failure(&mut self, operation_ids: &[String], error: &TransportError) -> PushFailure {
        let now = self.clock.now_ms();
        if !matches!(error, TransportError::Cancelled) {
            self.state.forget_encryption_record();
        }
        match error {
            TransportError::Cancelled => {
                if let Err(error) = self.release_claim(
                    operation_ids,
                    now,
                    DiagnosticCategory::Unavailable,
                    "sync push was cancelled",
                ) {
                    return PushFailure::Return(self.storage_failure(&error));
                }
                PushFailure::Return(SyncCycleOutcome::retry(SyncStatus::Pending, now))
            }
            TransportError::AuthenticationRequired => {
                if let Err(error) = self.release_claim(
                    operation_ids,
                    now,
                    DiagnosticCategory::Unavailable,
                    "sync session expired during push",
                ) {
                    return PushFailure::Return(self.storage_failure(&error));
                }
                PushFailure::Return(SyncCycleOutcome::settled(
                    SyncStatus::AuthenticationRequired,
                ))
            }
            TransportError::Validation(detail)
                if detail == VALIDATION_DETAIL_WORKSPACE_ENCRYPTED =>
            {
                let (reason, detail) = refused_by_encrypted_workspace(self.sealer.is_some());
                PushFailure::Return(self.release_blocked(operation_ids, reason, detail))
            }
            TransportError::Validation(detail) if detail == VALIDATION_DETAIL_QUOTA_EXCEEDED => {
                PushFailure::Defer(self.release_blocked(
                    operation_ids,
                    BLOCKED_REASON_QUOTA_EXCEEDED,
                    "cloud storage for this workspace is full",
                ))
            }
            TransportError::Validation(detail) => {
                let detail = detail.clone();
                let rejections = self.state.record_rejection(operation_ids, &detail);
                if rejections >= CONSECUTIVE_REJECTIONS_BEFORE_PARKING {
                    match self.park_claimed(operation_ids, BLOCKED_OPERATION_REASON_CLOUD_REJECTED)
                    {
                        Ok(()) => {
                            self.state.rejection = None;
                            return PushFailure::Continue;
                        }
                        Err(StorageError::ReleaseRequired(reason)) => {
                            return PushFailure::Defer(self.release_blocked(
                                operation_ids,
                                BLOCKED_REASON_REJECTED_BATCH,
                                &format!("{detail}; {reason}"),
                            ));
                        }
                        Err(error) => return PushFailure::Return(self.storage_failure(&error)),
                    }
                }
                PushFailure::Defer(self.release_blocked(
                    operation_ids,
                    BLOCKED_REASON_REJECTED_BATCH,
                    &error.to_string(),
                ))
            }
            TransportError::AuthorizationDenied
            | TransportError::Conflict(_)
            | TransportError::UnsupportedProtocol(_)
            | TransportError::RouteUnavailable
            | TransportError::LogTruncated => {
                let reason = match error {
                    TransportError::AuthorizationDenied => BLOCKED_REASON_AUTHORIZATION_DENIED,
                    TransportError::Conflict(_) => BLOCKED_REASON_PUSH_CONFLICT,
                    TransportError::UnsupportedProtocol(_) => BLOCKED_REASON_PROTOCOL_MISMATCH,
                    TransportError::RouteUnavailable => BLOCKED_REASON_SERVER_TOO_OLD,
                    _ => BLOCKED_REASON_LOG_TRUNCATED,
                };
                PushFailure::Defer(self.release_blocked(operation_ids, reason, &error.to_string()))
            }
            TransportError::RateLimited { .. }
            | TransportError::Transient(_)
            | TransportError::Server { .. }
            | TransportError::ResponseTooLarge => {
                let retry_at =
                    now.saturating_add(self.state.backoff.next_delay_ms(error.retry_hint_ms()));
                if let Err(error) = self.release_claim(
                    operation_ids,
                    retry_at,
                    DiagnosticCategory::Unavailable,
                    &error.to_string(),
                ) {
                    return PushFailure::Return(self.storage_failure(&error));
                }
                PushFailure::Defer(SyncCycleOutcome::retry(
                    SyncStatus::Retrying {
                        next_attempt_at: retry_at,
                    },
                    retry_at,
                ))
            }
        }
    }

    fn release_blocked(
        &mut self,
        operation_ids: &[String],
        reason: &str,
        detail: &str,
    ) -> SyncCycleOutcome {
        let retry_at = self
            .clock
            .now_ms()
            .saturating_add(self.config.blocked_retry_delay_ms);
        if let Err(error) = self.release_claim(
            operation_ids,
            retry_at,
            DiagnosticCategory::InvalidInput,
            detail,
        ) {
            return self.storage_failure(&error);
        }
        SyncCycleOutcome::retry(SyncStatus::blocked(reason, detail), retry_at)
    }

    fn release_claim(
        &self,
        operation_ids: &[String],
        retry_at_ms: i64,
        category: DiagnosticCategory,
        message: &str,
    ) -> Result<(), StorageError> {
        if operation_ids.is_empty() {
            return Ok(());
        }
        let diagnostic = Diagnostic::new(DiagnosticContext::Sync, category, message);
        self.queue.release_sync_operations(
            &self.config.worker_id,
            operation_ids,
            retry_at_ms.max(0),
            &diagnostic,
        )
    }

    fn pull_phase(&mut self) -> Result<bool, SyncCycleOutcome> {
        let mut pages = 0;
        loop {
            if self.cancellation.is_cancelled() {
                return Err(SyncCycleOutcome::retry(
                    SyncStatus::Pending,
                    self.clock.now_ms(),
                ));
            }
            let connection = match self.queue.sync_connection() {
                Ok(Some(connection)) => connection,
                Ok(None) => return Err(SyncCycleOutcome::settled(SyncStatus::LocalOnly)),
                Err(error) => return Err(self.storage_failure(&error)),
            };
            match self.pull_page(&connection)? {
                PullPage::Drained => return Ok(false),
                PullPage::Applied => {}
            }
            pages += 1;
            if pages >= self.config.max_pull_pages_per_cycle {
                return Ok(true);
            }
        }
    }

    fn pull_page(&mut self, connection: &SyncConnection) -> Result<PullPage, SyncCycleOutcome> {
        let cursor = connection.observed_server_sequence;
        let limit = self.state.pull_batch_limit(self.config);
        let response =
            self.transport
                .pull(&connection.workspace_id, cursor, limit, self.cancellation);
        let mut response = match response {
            Ok(response) => response,
            Err(TransportError::LogTruncated) => return Err(self.log_truncated()),
            Err(error) => return Err(self.pull_failure(&error)),
        };
        match &self.sealer {
            Some(sealer) => {
                if let Err(error) = sealer.open_pull_response(
                    self.transport,
                    self.assets,
                    &mut response,
                    self.cancellation,
                ) {
                    return Err(match &error {
                        OpenFailure::Unreadable(detail) => self.sealed_content_unreadable(detail),
                        OpenFailure::Downgrade(detail) => self.parked_for_encryption(
                            BLOCKED_REASON_ENCRYPTION_DOWNGRADE_REFUSED,
                            detail,
                        ),
                        OpenFailure::Rejected(detail) => self.rejected_pull(detail),
                        OpenFailure::Storage(detail) => {
                            self.parked_for_encryption(BLOCKED_REASON_STORAGE_FAILURE, detail)
                        }
                        OpenFailure::Transport(error) => self.pull_failure(error),
                    });
                }
            }
            None => {
                if response
                    .operations
                    .iter()
                    .any(|operation| operation.payload.is_sealed())
                {
                    return Err(self.encryption_key_required(
                        "another device encrypted this workspace; enter its recovery code to keep syncing",
                    ));
                }
            }
        }
        if let Err(error) = resolve_chunked_operations(
            self.transport,
            &connection.workspace_id,
            &mut response,
            self.cancellation,
        )
        .and_then(|_| {
            resolve_asset_content(
                self.transport,
                self.assets,
                &connection.workspace_id,
                &response,
                self.cancellation,
            )
        }) {
            return Err(self.pull_failure(&error));
        }
        if let Some(detail) = malformed_page(&response, cursor, limit) {
            return Err(self.rejected_pull(&detail));
        }
        if response.operations.is_empty() {
            return Ok(PullPage::Drained);
        }
        for operations in response.operations.chunks(PULL_APPLY_SUB_BATCH_OPERATIONS) {
            self.apply_sub_batch(operations)?;
        }
        self.state.restore_pull_batch_limit();
        let advanced = match self.queue.sync_connection() {
            Ok(Some(connection)) => connection.observed_server_sequence,
            Ok(None) => return Err(SyncCycleOutcome::settled(SyncStatus::LocalOnly)),
            Err(error) => return Err(self.storage_failure(&error)),
        };
        if advanced <= cursor {
            return Err(self.rejected_pull(&format!(
                "pull page after sequence {cursor} did not advance the cursor"
            )));
        }
        if advanced >= response.latest_server_sequence {
            return Ok(PullPage::Drained);
        }
        Ok(PullPage::Applied)
    }

    /// Runs once per process: what a build can read does not change while
    /// it runs, so a later attempt could only repeat the same answer.
    fn replay_deferred(&mut self) -> Result<(), SyncCycleOutcome> {
        match self.queue.deferred_operation_count() {
            Ok(0) => {
                self.state.replay_attempted = true;
                return Ok(());
            }
            Ok(_) => {}
            Err(error) => return Err(self.storage_failure(&error)),
        }
        match self.queue.replay_deferred_operations(self.clock.now_ms()) {
            Ok(replayed) => {
                for (operation, _) in &replayed {
                    self.changes.record(operation);
                }
                self.changes.capability_changed |= !replayed.is_empty();
                self.state.replay_attempted = true;
                Ok(())
            }
            Err(StorageError::Busy(_)) => Err(self.busy_retry()),
            Err(error) => Err(self.storage_failure(&error)),
        }
    }

    fn apply_sub_batch(
        &mut self,
        operations: &[ReplicatedWorkspaceOperation],
    ) -> Result<(), SyncCycleOutcome> {
        match self
            .queue
            .apply_remote_operations(operations, self.clock.now_ms())
        {
            Ok(outcomes) => {
                self.changes.capability_changed |= outcomes
                    .iter()
                    .any(|outcome| matches!(outcome, RemoteSyncApplyOutcome::Deferred));
                for (operation, outcome) in operations.iter().zip(outcomes.iter()) {
                    if matches!(
                        outcome,
                        RemoteSyncApplyOutcome::Applied(_)
                            | RemoteSyncApplyOutcome::Superseded { .. }
                    ) && let Some(envelope) = operation.payload.inline_operation()
                    {
                        self.changes.record(&envelope.operation);
                    }
                }
                self.state.backoff.reset();
                Ok(())
            }
            Err(StorageError::Busy(_)) => Err(self.busy_retry()),
            Err(error @ StorageError::Backend(_)) => Err(self.storage_failure(&error)),
            Err(error) => Err(self.rejected_pull(&error.to_string())),
        }
    }

    fn log_truncated(&mut self) -> SyncCycleOutcome {
        let now = self.clock.now_ms();
        match self.queue.sync_connection() {
            Ok(Some(connection)) if connection.restored => {
                if let Err(error) = self.queue.park_restored_outbox(now) {
                    return self.storage_failure(&error);
                }
            }
            Ok(_) => {}
            Err(error) => return self.storage_failure(&error),
        }
        match self.queue.next_sync_attempt_at() {
            Ok(None) => {
                self.state.rehydration_requested = true;
                SyncCycleOutcome::retry(SyncStatus::Rehydrating, now)
            }
            Ok(Some(_)) => {
                let retry_at = now.saturating_add(self.config.blocked_retry_delay_ms);
                SyncCycleOutcome::retry(
                    SyncStatus::blocked(
                        BLOCKED_REASON_LOG_TRUNCATED,
                        "the cloud compacted operations this device has not received while local changes are still waiting to upload",
                    ),
                    retry_at,
                )
            }
            Err(error) => self.storage_failure(&error),
        }
    }

    fn pull_failure(&mut self, error: &TransportError) -> SyncCycleOutcome {
        let now = self.clock.now_ms();
        match error {
            TransportError::Cancelled => SyncCycleOutcome::retry(SyncStatus::Pending, now),
            TransportError::AuthenticationRequired => {
                SyncCycleOutcome::settled(SyncStatus::AuthenticationRequired)
            }
            TransportError::LogTruncated => self.log_truncated(),
            TransportError::AuthorizationDenied
            | TransportError::Validation(_)
            | TransportError::Conflict(_)
            | TransportError::RouteUnavailable
            | TransportError::UnsupportedProtocol(_) => {
                let retry_at = now.saturating_add(self.config.blocked_retry_delay_ms);
                let reason = match error {
                    TransportError::AuthorizationDenied => BLOCKED_REASON_AUTHORIZATION_DENIED,
                    TransportError::UnsupportedProtocol(_) => BLOCKED_REASON_PROTOCOL_MISMATCH,
                    TransportError::RouteUnavailable => BLOCKED_REASON_SERVER_TOO_OLD,
                    _ => BLOCKED_REASON_REJECTED_BATCH,
                };
                SyncCycleOutcome::retry(SyncStatus::blocked(reason, error.to_string()), retry_at)
            }
            TransportError::ResponseTooLarge => {
                self.state.shrink_pull_batch_limit(self.config);
                self.transient_retry(error)
            }
            TransportError::RateLimited { .. }
            | TransportError::Transient(_)
            | TransportError::Server { .. } => self.transient_retry(error),
        }
    }

    fn transient_retry(&mut self, error: &TransportError) -> SyncCycleOutcome {
        let retry_at = self
            .clock
            .now_ms()
            .saturating_add(self.state.backoff.next_delay_ms(error.retry_hint_ms()));
        SyncCycleOutcome::retry(
            SyncStatus::Retrying {
                next_attempt_at: retry_at,
            },
            retry_at,
        )
    }

    fn busy_retry(&mut self) -> SyncCycleOutcome {
        let retry_at = self
            .clock
            .now_ms()
            .saturating_add(self.state.backoff.next_delay_ms(None));
        SyncCycleOutcome::retry(
            SyncStatus::Retrying {
                next_attempt_at: retry_at,
            },
            retry_at,
        )
    }

    /// A key problem is never transient: the cycle parks with a reason the
    /// settings surface can act on instead of retrying into a loop.
    fn parked_for_encryption(&self, reason: &str, detail: &str) -> SyncCycleOutcome {
        let retry_at = self
            .clock
            .now_ms()
            .saturating_add(self.config.blocked_retry_delay_ms);
        SyncCycleOutcome::retry(SyncStatus::blocked(reason, detail), retry_at)
    }

    fn encryption_key_required(&self, detail: &str) -> SyncCycleOutcome {
        self.parked_for_encryption(BLOCKED_REASON_ENCRYPTION_KEY_REQUIRED, detail)
    }

    fn sealed_content_unreadable(&self, detail: &str) -> SyncCycleOutcome {
        self.parked_for_encryption(BLOCKED_REASON_SEALED_CONTENT_UNREADABLE, detail)
    }

    fn rejected_pull(&self, detail: &str) -> SyncCycleOutcome {
        let retry_at = self
            .clock
            .now_ms()
            .saturating_add(self.config.blocked_retry_delay_ms);
        SyncCycleOutcome::retry(
            SyncStatus::blocked(BLOCKED_REASON_REJECTED_PULL, detail),
            retry_at,
        )
    }

    fn acknowledge_failure(&mut self, error: &TransportError) -> SyncCycleOutcome {
        let now = self.clock.now_ms();
        match error {
            TransportError::Cancelled => SyncCycleOutcome::retry(SyncStatus::Pending, now),
            TransportError::AuthenticationRequired => {
                SyncCycleOutcome::settled(SyncStatus::AuthenticationRequired)
            }
            TransportError::AuthorizationDenied
            | TransportError::Validation(_)
            | TransportError::Conflict(_)
            | TransportError::UnsupportedProtocol(_)
            | TransportError::RouteUnavailable
            | TransportError::LogTruncated => {
                let retry_at = now.saturating_add(self.config.blocked_retry_delay_ms);
                SyncCycleOutcome::retry(
                    SyncStatus::blocked(BLOCKED_REASON_REJECTED_ACKNOWLEDGEMENT, error.to_string()),
                    retry_at,
                )
            }
            TransportError::RateLimited { .. }
            | TransportError::Transient(_)
            | TransportError::Server { .. }
            | TransportError::ResponseTooLarge => self.transient_retry(error),
        }
    }

    fn settle(&mut self) -> SyncCycleOutcome {
        match self.queue.has_pending_sync_operations() {
            Ok(false) => {
                self.state.backoff.reset();
                SyncCycleOutcome::settled(SyncStatus::UpToDate)
            }
            Ok(true) => match self.queue.next_sync_attempt_at() {
                Ok(Some(next_attempt_at)) => {
                    let next_attempt_at = next_attempt_at.max(self.clock.now_ms());
                    SyncCycleOutcome::retry(
                        SyncStatus::Retrying { next_attempt_at },
                        next_attempt_at,
                    )
                }
                Ok(None) => self.parked_status(),
                Err(error) => self.storage_failure(&error),
            },
            Err(error) => self.storage_failure(&error),
        }
    }

    fn parked_status(&mut self) -> SyncCycleOutcome {
        match self.queue.blocked_sync_operations() {
            Ok(blocked) if blocked.is_empty() => {
                let now = self.clock.now_ms();
                let retry_at = match self.queue.earliest_sync_claim_at() {
                    Ok(Some(claimed_at)) => claimed_at
                        .saturating_add(self.config.lease_ms)
                        .max(now.saturating_add(1)),
                    Ok(None) => now.saturating_add(self.state.backoff.next_delay_ms(None)),
                    Err(error) => return self.storage_failure(&error),
                };
                SyncCycleOutcome::retry(SyncStatus::Pending, retry_at)
            }
            Ok(blocked) => {
                let shared_reason = blocked
                    .iter()
                    .all(|row| row.reason_code == blocked[0].reason_code)
                    .then(|| blocked[0].reason_code.clone());
                let reason =
                    shared_reason.unwrap_or_else(|| BLOCKED_REASON_BLOCKED_OPERATIONS.to_string());
                let detail = format!(
                    "{} local change(s) could not be uploaded and wait in the sync recovery list",
                    blocked.len()
                );
                SyncCycleOutcome::settled(SyncStatus::blocked(&reason, detail))
            }
            Err(error) => self.storage_failure(&error),
        }
    }

    fn storage_failure(&mut self, error: &StorageError) -> SyncCycleOutcome {
        storage_failure(self.clock, &mut self.state.backoff, self.config, error)
    }
}

/// Compares the key this device holds with the cloud's encryption record,
/// returning the blocked reason and detail when uploading would put plaintext
/// into an encrypted workspace or seal under a key the workspace does not use.
pub(crate) fn encryption_mismatch(
    sealer: Option<&WorkspaceSealer>,
    marker: Option<&WorkspaceEncryptionMarker>,
) -> Option<(&'static str, String)> {
    let marker = marker?;
    match sealer {
        None => Some((
            BLOCKED_REASON_ENCRYPTION_KEY_REQUIRED,
            "this workspace is encrypted in the cloud; enter its recovery code so changes on this device upload sealed".into(),
        )),
        Some(sealer) if sealer.key_id() != marker.key_id => Some((
            BLOCKED_REASON_SEALED_CONTENT_UNREADABLE,
            format!(
                "this device holds key {} but the workspace is encrypted with key {}; enter the workspace recovery code again",
                sealer.key_id(),
                marker.key_id
            ),
        )),
        Some(_) => None,
    }
}

/// How a 423 from the service reads on this device: without a key it needs
/// the recovery code; with one, the service holds the workspace under a
/// different key.
pub(crate) fn refused_by_encrypted_workspace(holds_key: bool) -> (&'static str, &'static str) {
    if holds_key {
        (
            BLOCKED_REASON_SEALED_CONTENT_UNREADABLE,
            "the cloud refused content sealed with this device's key; enter the workspace recovery code again",
        )
    } else {
        (
            BLOCKED_REASON_ENCRYPTION_KEY_REQUIRED,
            "the cloud refused an unencrypted upload because this workspace is encrypted; enter its recovery code",
        )
    }
}

fn is_hydration_candidate(connection: &SyncConnection) -> bool {
    connection.observed_server_sequence == 0 && connection.next_client_sequence == 1
}

fn malformed_page(response: &SyncPullResponse, cursor: u64, limit: usize) -> Option<String> {
    if let Err(error) = response.validate() {
        return Some(format!("pull response failed validation: {error}"));
    }
    if response.operations.len() > limit {
        return Some(format!(
            "pull response carried {} operations for a page limit of {limit}",
            response.operations.len()
        ));
    }
    if response.operations.is_empty() && response.latest_server_sequence > cursor {
        return Some(format!(
            "pull response was empty although the log extends to {} past cursor {cursor}",
            response.latest_server_sequence
        ));
    }
    None
}

/// A failing local database is never a reason to lose or retry work
/// blindly: a busy or locked database is retried shortly; anything else is
/// surfaced as a visible block with the bounded backend message.
pub fn storage_failure(
    clock: &dyn SyncClock,
    backoff: &mut SyncBackoff,
    config: &SyncCycleConfig,
    error: &StorageError,
) -> SyncCycleOutcome {
    if matches!(error, StorageError::Busy(_)) {
        let retry_at = clock.now_ms().saturating_add(backoff.next_delay_ms(None));
        return SyncCycleOutcome::retry(
            SyncStatus::Retrying {
                next_attempt_at: retry_at,
            },
            retry_at,
        );
    }
    let retry_at = clock.now_ms().saturating_add(config.blocked_retry_delay_ms);
    SyncCycleOutcome::retry(
        SyncStatus::blocked(BLOCKED_REASON_STORAGE_FAILURE, error.to_string()),
        retry_at,
    )
}

pub(crate) fn bounded_detail(detail: &str) -> String {
    if detail.chars().count() <= MAX_BLOCKED_DETAIL_CHARS {
        return detail.to_string();
    }
    detail.chars().take(MAX_BLOCKED_DETAIL_CHARS).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn change_set_separates_documents_from_structure_and_saturates() {
        let mut changes = RemoteChangeSet::default();
        assert!(changes.is_empty());
        changes.record(&WorkspaceOperation::SaveDocument {
            note_id: "note-1".into(),
            document_json: serde_json::json!({"type": "doc", "content": []}),
            markdown: "body".into(),
            word_count: 1,
            expected_revision: 1,
            at: 1,
        });
        assert_eq!(changes.note_ids, ["note-1"]);
        assert!(!changes.structure_changed);
        changes.record(&WorkspaceOperation::RenameNode {
            id: "note-1".into(),
            title: "Renamed".into(),
            at: 2,
        });
        assert!(changes.structure_changed);
        assert!(!changes.full);
        for index in 0..=FULL_CHANGE_NOTE_THRESHOLD {
            changes.record_note(&format!("note-{index}"));
        }
        assert!(changes.full);
        assert!(changes.note_ids.is_empty());
    }

    #[test]
    fn a_superseded_task_operation_reports_its_note_as_changed() {
        let mut changes = RemoteChangeSet::default();
        changes.record(&WorkspaceOperation::DeleteTask {
            id: "task-1".into(),
            document: Some(Box::new(skriuw_domain::TaskSourceDocument {
                note_id: "note-1".into(),
                document_json: serde_json::json!({"type": "doc", "content": []}),
                markdown: String::new(),
                word_count: 0,
                expected_revision: 1,
            })),
            at: 1,
        });
        assert_eq!(changes.note_ids, ["note-1"]);
        assert!(changes.structure_changed);
    }

    #[test]
    fn blocked_detail_is_bounded() {
        let long = "x".repeat(MAX_BLOCKED_DETAIL_CHARS + 50);
        let SyncStatus::Blocked { detail, .. } = SyncStatus::blocked("reason", &long) else {
            panic!("expected a blocked status");
        };
        assert_eq!(
            detail.map(|detail| detail.len()),
            Some(MAX_BLOCKED_DETAIL_CHARS)
        );
    }

    #[test]
    fn status_serializes_with_camel_case_tags() {
        let json = serde_json::to_value(SyncStatus::blocked("rejected_pull", "gap")).unwrap();
        assert_eq!(json["state"], "blocked");
        assert_eq!(json["reason"], "rejected_pull");
        assert_eq!(json["detail"], "gap");
        let json = serde_json::to_value(SyncStatus::Rehydrating).unwrap();
        assert_eq!(json["state"], "rehydrating");
        let json = serde_json::to_value(SyncStatus::Retrying { next_attempt_at: 5 }).unwrap();
        assert_eq!(json["nextAttemptAt"], 5);
    }

    #[test]
    fn identical_rejections_count_and_different_ones_restart() {
        let mut state = SyncCycleState::new(SyncBackoffConfig::default());
        let ids = vec!["op-1".to_string()];
        assert_eq!(state.record_rejection(&ids, "bad"), 1);
        assert_eq!(state.record_rejection(&ids, "bad"), 2);
        assert_eq!(state.record_rejection(&ids, "worse"), 1);
        assert_eq!(state.record_rejection(&ids, "worse"), 2);
        assert_eq!(state.record_rejection(&ids, "worse"), 3);
    }

    #[test]
    fn pull_limit_halves_to_one_and_restores() {
        let config = SyncCycleConfig {
            pull_batch_limit: 5,
            ..SyncCycleConfig::default()
        };
        let mut state = SyncCycleState::new(SyncBackoffConfig::default());
        assert_eq!(state.pull_batch_limit(&config), 5);
        state.shrink_pull_batch_limit(&config);
        assert_eq!(state.pull_batch_limit(&config), 2);
        state.shrink_pull_batch_limit(&config);
        assert_eq!(state.pull_batch_limit(&config), 1);
        state.shrink_pull_batch_limit(&config);
        assert_eq!(state.pull_batch_limit(&config), 1);
        state.restore_pull_batch_limit();
        assert_eq!(state.pull_batch_limit(&config), 5);
    }
}
