use crate::support;

use std::sync::Arc;

use skriuw_domain::{
    AnnotationComment, AnnotationStatus, ClientSyncOperation, NodePlacement, NodePosition,
    NoteProperty, NotePropertyField, NotePropertyValue, PromptInputShape, PromptParameters,
    SyncOperationPayload, SyncPushRequest, TaskPriority, TaskSource, TaskSourceDocument,
    TaskStatus, VersionedNotePropertyValue, WorkspaceAnnotation, WorkspaceOperation,
    WorkspaceOperationEnvelope, WorkspacePrompt, WorkspaceTag, WorkspaceTask,
};
use skriuw_sqlite::SqliteWorkspace;
use skriuw_storage::{
    NewSyncConnection, StorageError, SyncRecovery, WorkspaceMaintenance, WorkspaceStorage,
    WorkspaceSyncQueue,
};
use skriuw_sync::{
    ACKNOWLEDGEMENT_REFRESH_MS, BLOCKED_OPERATION_REASON_ASSET_CONTENT_MISSING,
    BLOCKED_REASON_LOG_TRUNCATED, BLOCKED_REASON_REJECTED_BATCH, BLOCKED_REASON_REJECTED_PULL,
    BLOCKED_REASON_RESTORED_BACKUP_WAITING, SyncBackoffConfig, SyncCancellation, SyncClock,
    SyncCycleConfig, SyncCycleOutcome, SyncCycleState, SyncStatus, SyncTransport, run_sync_cycle,
};
use support::{
    FakeAssetStore, FakeClock, FakeServer, FakeTransport, PullFault, PushFault, attach_image,
    create_folder, create_note, move_into, rename_node, save_document, save_large_document,
    superseded_history,
};

const WORKSPACE: &str = "workspace-1";

struct Device {
    storage: SqliteWorkspace,
    transport: Arc<FakeTransport>,
    assets: Arc<FakeAssetStore>,
    clock: Arc<FakeClock>,
    state: SyncCycleState,
    cancellation: SyncCancellation,
    config: SyncCycleConfig,
}

impl Device {
    fn open(server: &Arc<FakeServer>, device_id: &str, clock: &Arc<FakeClock>) -> Self {
        Self::with_storage(
            SqliteWorkspace::open_in_memory().expect("open database"),
            server,
            device_id,
            clock,
        )
    }

    fn with_storage(
        storage: SqliteWorkspace,
        server: &Arc<FakeServer>,
        device_id: &str,
        clock: &Arc<FakeClock>,
    ) -> Self {
        Self {
            storage,
            transport: FakeTransport::new(server, device_id),
            assets: FakeAssetStore::new(),
            clock: Arc::clone(clock),
            state: SyncCycleState::new(SyncBackoffConfig {
                base_delay_ms: 1_000,
                max_delay_ms: 60_000,
                jitter_seed: 11,
            }),
            cancellation: SyncCancellation::new(),
            config: SyncCycleConfig::default(),
        }
    }

    fn connect(&self, device_id: &str) {
        self.storage
            .connect_sync(&NewSyncConnection {
                workspace_id: WORKSPACE.into(),
                device_id: device_id.into(),
                connected_at: self.clock.now_ms().max(1),
                observed_server_sequence: 0,
            })
            .expect("connect sync");
    }

    fn apply(&self, operations: Vec<skriuw_domain::WorkspaceOperationEnvelope>) {
        self.storage
            .apply_operations(&operations)
            .expect("apply operations");
    }

    fn cycle(&mut self) -> SyncCycleOutcome {
        run_sync_cycle(
            &self.storage,
            self.transport.as_ref(),
            self.assets.as_ref(),
            self.clock.as_ref(),
            &self.cancellation,
            &mut self.state,
            &self.config,
        )
    }

    /// Drives cycles the way the coordinator does: `pending` and
    /// `rehydrating` run again at once, `retrying` and `blocked` wait for the
    /// reported deadline, everything else settles.
    fn settle(&mut self) -> SyncStatus {
        for _ in 0..12 {
            let outcome = self.cycle();
            match outcome.status {
                SyncStatus::Pending | SyncStatus::Rehydrating => {}
                SyncStatus::Retrying { .. } | SyncStatus::Blocked { .. } => {
                    if outcome.retry_at_ms.is_none() {
                        return outcome.status;
                    }
                    self.advance_past(&outcome);
                }
                settled => return settled,
            }
        }
        panic!("sync did not settle within the cycle budget");
    }

    fn settle_until_blocked(&mut self) -> SyncStatus {
        for _ in 0..12 {
            let outcome = self.cycle();
            if matches!(outcome.status, SyncStatus::Blocked { .. }) {
                return outcome.status;
            }
            self.advance_past(&outcome);
        }
        panic!("sync did not block within the cycle budget");
    }

    fn advance_past(&self, outcome: &SyncCycleOutcome) {
        if let Some(retry_at) = outcome.retry_at_ms {
            let delta = retry_at - self.clock.now_ms();
            if delta > 0 {
                self.clock.advance(delta + 1);
            }
        }
    }

    fn cursor(&self) -> u64 {
        self.storage
            .sync_connection()
            .expect("read connection")
            .expect("active connection")
            .observed_server_sequence
    }

    fn note_titles(&self) -> Vec<String> {
        let mut titles = self
            .storage
            .bootstrap()
            .expect("bootstrap")
            .nodes
            .iter()
            .map(|node| node.title.clone())
            .collect::<Vec<_>>();
        titles.sort();
        titles
    }

    fn markdown(&self, note_id: &str) -> String {
        self.storage
            .bootstrap()
            .expect("bootstrap")
            .documents
            .iter()
            .find(|document| document.note_id == note_id)
            .expect("document present")
            .markdown
            .clone()
    }

    fn revision(&self, note_id: &str) -> i64 {
        self.storage
            .bootstrap()
            .expect("bootstrap")
            .documents
            .iter()
            .find(|document| document.note_id == note_id)
            .expect("document present")
            .revision
    }

    fn blocked_reasons(&self) -> Vec<String> {
        self.storage
            .blocked_sync_operations()
            .expect("blocked operations")
            .into_iter()
            .map(|row| row.reason_code)
            .collect()
    }

    /// Every replicated fact the two devices are expected to agree on. Node
    /// ranks are excluded on purpose: placements are anchor-based, so sibling
    /// order converges while the absolute numbers are recomputed per device.
    fn replicated_shape(&self) -> String {
        let bootstrap = self.storage.bootstrap().expect("bootstrap");
        let mut lines = bootstrap
            .nodes
            .iter()
            .map(|node| {
                format!(
                    "node {} kind={:?} parent={:?} title={} pinned={:?} deleted={:?}",
                    node.id, node.kind, node.parent_id, node.title, node.pinned_at, node.deleted_at
                )
            })
            .chain(bootstrap.documents.iter().map(|document| {
                format!(
                    "doc {} words={} markdown={}",
                    document.note_id, document.word_count, document.markdown
                )
            }))
            .chain(
                bootstrap
                    .tags
                    .iter()
                    .map(|tag| format!("tag {} {} {:?}", tag.id, tag.name, tag.color)),
            )
            .chain(bootstrap.nodes.iter().map(|node| {
                format!(
                    "cover {} image={:?} gradient={:?} width={:?} transform={:?}",
                    node.id,
                    node.cover_image_id,
                    node.cover_gradient,
                    node.cover_full_width,
                    (
                        node.cover_position_x,
                        node.cover_position_y,
                        node.cover_zoom
                    )
                )
            }))
            .chain(bootstrap.tasks.iter().map(|task| {
                format!(
                    "task {} title={} status={:?} source={:?}",
                    task.id, task.title, task.status, task.source
                )
            }))
            .chain(
                bootstrap
                    .properties
                    .iter()
                    .map(|property| format!("property {property:?}")),
            )
            .chain(
                bootstrap
                    .prompts
                    .iter()
                    .map(|prompt| format!("prompt {} {}", prompt.id, prompt.name)),
            )
            .chain(
                bootstrap
                    .annotations
                    .iter()
                    .map(|annotation| format!("annotation {annotation:?}")),
            )
            .collect::<Vec<_>>();
        lines.sort();
        lines.join("\n")
    }
}

fn blocked_reason(status: &SyncStatus) -> Option<&str> {
    match status {
        SyncStatus::Blocked { reason, .. } => Some(reason.as_str()),
        _ => None,
    }
}

fn blocked_detail(status: &SyncStatus) -> Option<&str> {
    match status {
        SyncStatus::Blocked { detail, .. } => detail.as_deref(),
        _ => None,
    }
}

/// A shared note that both devices hold at the same server state, so a
/// scenario can start from a converged pair.
fn shared_note(server: &Arc<FakeServer>, clock: &Arc<FakeClock>) -> (Device, Device) {
    let mut device_a = Device::open(server, "device-a", clock);
    device_a.connect("device-a");
    device_a.apply(vec![create_note("note-shared", "Shared", 1)]);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);
    let mut device_b = Device::open(server, "device-b", clock);
    device_b.connect("device-b");
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    (device_a, device_b)
}

#[test]
fn local_only_mode_performs_no_network_calls() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);

    device.apply(vec![create_note("note-1", "Local note", 1)]);
    let outcome = device.cycle();

    assert_eq!(outcome.status, SyncStatus::LocalOnly);
    assert_eq!(outcome.retry_at_ms, None);
    assert_eq!(device.transport.total_calls(), 0);
    assert_eq!(server.log_len(), 0);
}

#[test]
fn connected_idle_workspace_reports_up_to_date() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");

    let outcome = device.cycle();

    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert!(!outcome.workspace_changed());
    assert_eq!(device.transport.push_calls(), 0);
    assert_eq!(device.transport.pull_calls(), 1);
}

#[test]
fn offline_edits_commit_locally_and_upload_after_restart() {
    let directory = tempfile::tempdir().expect("temp directory");
    let database_path = directory.path().join("workspace.db");
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);

    {
        let mut device = Device::with_storage(
            SqliteWorkspace::open(&database_path).expect("open database"),
            &server,
            "device-a",
            &clock,
        );
        device.connect("device-a");
        device.apply(vec![create_note("note-1", "Offline first", 1)]);
        device.apply(vec![create_note("note-2", "Offline second", 2)]);
        device.transport.script_push_fault(PushFault::Transient);
        let outcome = device.cycle();
        assert!(matches!(outcome.status, SyncStatus::Retrying { .. }));
        assert_eq!(server.log_len(), 0);
        assert_eq!(device.note_titles(), ["Offline first", "Offline second"]);
        device.advance_past(&outcome);
    }

    let mut restarted = Device::with_storage(
        SqliteWorkspace::open(&database_path).expect("reopen database"),
        &server,
        "device-a",
        &clock,
    );
    let outcome = restarted.cycle();

    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 2);
    assert_eq!(restarted.cursor(), 2);
}

#[test]
fn acknowledgement_loss_retries_the_same_operation_identity() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Once only", 1)]);

    device.transport.script_push_fault(PushFault::DropResponse);
    let outcome = device.cycle();
    assert!(matches!(outcome.status, SyncStatus::Retrying { .. }));
    assert_eq!(server.log_len(), 1);

    device.advance_past(&outcome);
    let outcome = device.cycle();

    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
    assert_eq!(server.operation_ids().len(), 1);
    assert_eq!(device.cursor(), 1);
}

#[test]
fn stale_claims_wait_for_their_lease_instead_of_spinning() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Claimed before a crash", 1)]);

    let stale = device
        .storage
        .claim_sync_operations("sync-coordinator", 1_000, 30_000, 64)
        .expect("claim");
    assert!(stale.is_some());

    device.clock.advance(5_000);
    let outcome = device.cycle();

    assert_eq!(outcome.status, SyncStatus::Pending);
    assert_eq!(outcome.retry_at_ms, Some(31_000));

    device.advance_past(&outcome);
    let outcome = device.cycle();

    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
}

#[test]
fn lost_acknowledgement_resolves_through_local_echo_without_reapplying() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Echoed", 1)]);

    device.transport.script_push_fault(PushFault::DropResponse);
    let retrying = device.cycle();
    assert!(matches!(retrying.status, SyncStatus::Retrying { .. }));

    let outcome = device.cycle();

    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert!(
        !outcome.workspace_changed(),
        "a local echo is not a remote change"
    );
    assert_eq!(device.cursor(), 1);
    assert_eq!(device.note_titles(), ["Echoed"]);

    device.advance_past(&retrying);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
}

#[test]
fn pull_duplicates_never_reapply_content() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");

    writer.apply(vec![create_note("note-1", "First", 1)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);
    let first_pull = reader.cycle();
    assert_eq!(first_pull.status, SyncStatus::UpToDate);
    assert_eq!(first_pull.changes.note_ids, ["note-1"]);
    assert!(first_pull.changes.structure_changed);
    assert!(!first_pull.changes.full);
    assert_eq!(reader.cursor(), 1);

    writer.apply(vec![create_note("note-2", "Second", 2)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);

    reader.transport.script_pull_fault(PullFault::Overlap);
    let outcome = reader.cycle();

    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(
        outcome.changes.note_ids,
        ["note-2"],
        "the duplicate first note contributes no change"
    );
    assert_eq!(reader.cursor(), 2);
    assert_eq!(reader.note_titles(), ["First", "Second"]);
}

#[test]
fn cursor_gaps_and_malformed_responses_are_rejected_pulls_that_keep_the_cursor() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");

    writer.apply(vec![create_note("note-1", "One", 1)]);
    writer.apply(vec![create_note("note-2", "Two", 2)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);

    reader.transport.script_pull_fault(PullFault::Gap);
    let gap = reader.cycle();
    assert_eq!(
        blocked_reason(&gap.status),
        Some(BLOCKED_REASON_REJECTED_PULL)
    );
    assert!(
        blocked_detail(&gap.status).is_some_and(|detail| detail.contains("server sequence")),
        "the block names the gap: {:?}",
        gap.status
    );
    assert_eq!(reader.cursor(), 0);

    reader.transport.script_pull_fault(PullFault::WrongProtocol);
    reader.advance_past(&gap);
    let malformed = reader.cycle();
    assert_eq!(
        blocked_reason(&malformed.status),
        Some(BLOCKED_REASON_REJECTED_PULL)
    );
    assert_eq!(reader.cursor(), 0);

    reader.advance_past(&malformed);
    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);
    assert_eq!(reader.cursor(), 2);
    assert_eq!(reader.note_titles(), ["One", "Two"]);
}

#[test]
fn unappliable_remote_operations_are_superseded_while_later_operations_proceed() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let foreign = FakeTransport::new(&server, "device-c");
    let request = SyncPushRequest::v1(
        "device-c",
        vec![
            ClientSyncOperation {
                operation_id: "op-orphan".into(),
                client_sequence: 1,
                base_server_sequence: 0,
                payload: SyncOperationPayload::inline(rename_node(
                    "missing-note",
                    "Never created",
                    1,
                )),
            },
            ClientSyncOperation {
                operation_id: "op-valid".into(),
                client_sequence: 2,
                base_server_sequence: 0,
                payload: SyncOperationPayload::inline(create_note(
                    "note-c",
                    "Survives the orphan",
                    2,
                )),
            },
        ],
    );
    foreign
        .push(WORKSPACE, &request, &SyncCancellation::new())
        .expect("seed foreign operations");

    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    let outcome = device.cycle();

    assert_eq!(
        outcome.status,
        SyncStatus::UpToDate,
        "an operation that cannot apply never asks the user anything"
    );
    assert_eq!(device.cursor(), 2);
    assert_eq!(device.note_titles(), ["Survives the orphan"]);
    assert!(outcome.changes.structure_changed);

    device.apply(vec![create_note("note-later", "Still syncing", 3)]);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 3);
}

#[test]
fn an_unknown_operation_does_not_stop_later_operations() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let author = FakeTransport::new(&server, "device-c");
    let request = SyncPushRequest::v1(
        "device-c",
        vec![ClientSyncOperation {
            operation_id: "op-create".into(),
            client_sequence: 1,
            base_server_sequence: 0,
            payload: SyncOperationPayload::inline(create_note("note-c", "Before", 1)),
        }],
    );
    author
        .push(WORKSPACE, &request, &SyncCancellation::new())
        .expect("seed the note");
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device.cursor(), 1);

    server.inject_raw(
        "device-later",
        serde_json::json!({
            "form": "inline",
            "operation": {
                "protocolVersion": 1,
                "operation": {"type": "create_calendar", "id": "cal-1", "name": "Work", "at": 2}
            }
        }),
    );
    let later = SyncPushRequest::v1(
        "device-c",
        vec![ClientSyncOperation {
            operation_id: "op-rename".into(),
            client_sequence: 2,
            base_server_sequence: 2,
            payload: SyncOperationPayload::inline(rename_node("note-c", "After", 3)),
        }],
    );
    author
        .push(WORKSPACE, &later, &SyncCancellation::new())
        .expect("push the later rename");

    assert_eq!(device.settle(), SyncStatus::UpToDate);
    assert_eq!(device.cursor(), 3);
    assert_eq!(device.note_titles(), ["After"]);
}

#[test]
fn a_chunked_unknown_operation_is_kept() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let bytes = format!(
        r#"{{"protocolVersion":1,"operation":{{"type":"create_calendar","id":"cal-1","notes":"{}"}}}}"#,
        "x".repeat(2_000)
    );
    let manifest = skriuw_domain::ContentManifest::build(
        skriuw_domain::ContentManifestKind::OperationEnvelope,
        "application/json",
        bytes.as_bytes(),
    )
    .expect("manifest");
    let mut offset = 0;
    for chunk in &manifest.chunks {
        let end = offset + chunk.byte_length as usize;
        server
            .put_chunk(WORKSPACE, &chunk.digest, &bytes.as_bytes()[offset..end])
            .expect("store chunk");
        offset = end;
    }
    let author = FakeTransport::new(&server, "device-later");
    author
        .push(
            WORKSPACE,
            &SyncPushRequest::v1(
                "device-later",
                vec![ClientSyncOperation {
                    operation_id: "op-later".into(),
                    client_sequence: 1,
                    base_server_sequence: 0,
                    payload: SyncOperationPayload::Chunked { manifest },
                }],
            ),
            &SyncCancellation::new(),
        )
        .expect("push chunked operation");
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-a", "Local", 1)]);
    assert_eq!(device.settle(), SyncStatus::UpToDate);
    assert_eq!(device.cursor(), 2);
    assert_eq!(device.note_titles(), ["Local"]);
}

fn gate(device: &Device) -> skriuw_domain::NewOperationGate {
    device
        .storage
        .sync_capability()
        .expect("capability view")
        .new_operations
}

#[test]
fn an_old_worker_never_parks_a_batch() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    server.set_worker_contract(None);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Pushed anyway", 1)]);
    assert_eq!(device.settle(), SyncStatus::UpToDate);
    assert_eq!(
        gate(&device),
        skriuw_domain::NewOperationGate::LockedUnknown
    );
    assert_eq!(server.log_len(), 1, "the note edit reached the log");
    assert!(device.blocked_reasons().is_empty(), "nothing was parked");
}

#[test]
fn a_rolled_back_worker_locks_the_gate_again() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    server.set_worker_contract(Some(2));
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "One", 1)]);
    let first = device.cycle();
    assert_eq!(first.status, SyncStatus::UpToDate);
    assert!(first.changes.capability_changed);
    assert_eq!(
        gate(&device),
        skriuw_domain::NewOperationGate::Open,
        "every active device reads tolerantly and the Worker is at contract 2"
    );

    server.set_worker_contract(None);
    clock.advance(ACKNOWLEDGEMENT_REFRESH_MS + 1);
    let rolled_back = device.cycle();
    assert!(rolled_back.changes.capability_changed);
    assert_eq!(
        gate(&device),
        skriuw_domain::NewOperationGate::LockedUnknown
    );
}

#[test]
fn pull_transport_failures_retry_or_pause_without_advancing() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    writer.apply(vec![create_note("note-1", "Remote", 1)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");

    reader.transport.script_pull_fault(PullFault::Transient);
    let transient = reader.cycle();
    assert!(matches!(transient.status, SyncStatus::Retrying { .. }));
    assert_eq!(reader.cursor(), 0);

    reader.transport.script_pull_fault(PullFault::AuthExpired);
    reader.advance_past(&transient);
    let expired = reader.cycle();
    assert_eq!(expired.status, SyncStatus::AuthenticationRequired);
    assert_eq!(reader.cursor(), 0);

    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);
    assert_eq!(reader.cursor(), 1);
    assert_eq!(reader.note_titles(), ["Remote"]);
}

#[test]
fn token_expiry_mid_pull_keeps_the_applied_page_and_resumes_from_it() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    writer.apply(vec![create_note("note-1", "First page", 1)]);
    writer.apply(vec![create_note("note-2", "Second page", 2)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.config.pull_batch_limit = 1;
    reader.connect("device-b");
    reader.transport.script_pull_fault(PullFault::Pass);
    reader.transport.script_pull_fault(PullFault::AuthExpired);

    let expired = reader.cycle();
    assert_eq!(expired.status, SyncStatus::AuthenticationRequired);
    assert_eq!(
        reader.cursor(),
        1,
        "the page applied before expiry stays applied and the cursor stops there"
    );
    assert_eq!(reader.note_titles(), ["First page"]);
    assert_eq!(expired.changes.note_ids, ["note-1"]);

    let resumed = reader.cycle();
    assert_eq!(resumed.status, SyncStatus::UpToDate);
    assert_eq!(reader.cursor(), 2);
    assert_eq!(reader.note_titles(), ["First page", "Second page"]);
}

#[test]
fn expired_sessions_pause_and_resume_after_refresh() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Paused", 1)]);

    device.transport.script_push_fault(PushFault::AuthExpired);
    let outcome = device.cycle();

    assert_eq!(outcome.status, SyncStatus::AuthenticationRequired);
    assert_eq!(outcome.retry_at_ms, None);
    assert_eq!(server.log_len(), 0);
    assert_eq!(
        device.transport.pull_calls(),
        0,
        "an expired session never pulls with the dead token"
    );

    let outcome = device.cycle();
    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
}

#[test]
fn rate_limit_hints_set_a_durable_retry_time_that_refresh_clears() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Limited", 1)]);

    device
        .transport
        .script_push_fault(PushFault::RateLimited(120_000));
    let outcome = device.cycle();

    let retry_at = outcome.retry_at_ms.expect("retry time");
    assert!(retry_at >= clock.now_ms() + 120_000);
    assert!(matches!(outcome.status, SyncStatus::Retrying { .. }));

    clock.advance(1_000);
    let early = device.cycle();
    assert_eq!(server.log_len(), 0);
    assert_eq!(
        early.status,
        SyncStatus::Retrying {
            next_attempt_at: retry_at
        },
        "a delayed outbox row is never reported as up to date"
    );
    assert_eq!(
        device.storage.next_sync_attempt_at().expect("next attempt"),
        Some(retry_at)
    );

    let cleared = device
        .storage
        .reset_sync_retry_times(clock.now_ms())
        .expect("reset retry times");
    assert_eq!(cleared, 1);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
}

#[test]
fn cancellation_releases_the_claim_without_losing_work() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Cancelled", 1)]);

    device.cancellation.interrupt();
    let outcome = device.cycle();
    assert_eq!(outcome.status, SyncStatus::Pending);
    assert_eq!(server.log_len(), 0);

    device.cancellation.clear_interrupt();
    clock.advance(1);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
}

#[test]
fn pull_after_a_failed_push_still_receives_remote_changes() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    writer.apply(vec![create_note("note-remote", "From the writer", 1)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    reader.apply(vec![create_note("note-local", "Cannot upload yet", 1)]);
    reader.transport.script_push_fault(PushFault::Transient);

    let outcome = reader.cycle();

    assert!(
        matches!(outcome.status, SyncStatus::Retrying { .. }),
        "the failed push is reported: {:?}",
        outcome.status
    );
    assert_eq!(
        reader.note_titles(),
        ["Cannot upload yet", "From the writer"],
        "the pull still ran after the failed push"
    );
    assert_eq!(reader.cursor(), 1);
    assert_eq!(outcome.changes.note_ids, ["note-remote"]);
    assert_eq!(server.log_len(), 1);

    reader.advance_past(&outcome);
    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 2);
}

#[test]
fn two_databases_exchange_operations_after_offline_edits_and_restart() {
    let directory = tempfile::tempdir().expect("temp directory");
    let path_a = directory.path().join("device-a.db");
    let path_b = directory.path().join("device-b.db");
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);

    {
        let device_a = Device::with_storage(
            SqliteWorkspace::open(&path_a).expect("open device a"),
            &server,
            "device-a",
            &clock,
        );
        device_a.connect("device-a");
        device_a.apply(vec![create_note("note-a", "From device A", 1)]);
        let device_b = Device::with_storage(
            SqliteWorkspace::open(&path_b).expect("open device b"),
            &server,
            "device-b",
            &clock,
        );
        device_b.connect("device-b");
        device_b.apply(vec![create_note("note-b", "From device B", 1)]);
    }

    let mut device_a = Device::with_storage(
        SqliteWorkspace::open(&path_a).expect("reopen device a"),
        &server,
        "device-a",
        &clock,
    );
    let mut device_b = Device::with_storage(
        SqliteWorkspace::open(&path_b).expect("reopen device b"),
        &server,
        "device-b",
        &clock,
    );

    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);

    assert_eq!(device_a.note_titles(), ["From device A", "From device B"]);
    assert_eq!(device_b.note_titles(), ["From device A", "From device B"]);
    assert_eq!(server.log_len(), 2);
    assert_eq!(device_a.replicated_shape(), device_b.replicated_shape());
}

/// The local-first onboarding order: write locally, sign in second, add a
/// device third. Nothing concurrent happens, so nothing may be preserved as
/// superseded — the devices simply agree. Documents seeded from an existing
/// workspace arrive as `CreateNote`, which restarts the receiving device's
/// revision counter, so this converges only while merge decisions ignore
/// that counter.
#[test]
fn a_workspace_written_before_the_first_sign_in_converges_on_a_second_device() {
    let directory = tempfile::tempdir().expect("temp directory");
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);

    let mut device_a = Device::with_storage(
        SqliteWorkspace::open(directory.path().join("device-a.db")).expect("open device a"),
        &server,
        "device-a",
        &clock,
    );
    device_a.apply(vec![create_folder("folder-1", "Projects", 1)]);
    device_a.apply(vec![create_note("note-1", "First", 1)]);
    device_a.apply(vec![create_note("note-2", "Second", 1)]);
    device_a.apply(vec![move_into("note-1", "folder-1", 2)]);
    device_a.apply(vec![save_document("note-1", 1, "First body", 3)]);
    device_a.apply(vec![save_document("note-2", 1, "Second body", 3)]);
    device_a.apply(vec![save_document("note-1", 2, "First body revised", 4)]);

    device_a.connect("device-a");
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);

    let mut device_b = Device::with_storage(
        SqliteWorkspace::open(directory.path().join("device-b.db")).expect("open device b"),
        &server,
        "device-b",
        &clock,
    );
    device_b.connect("device-b");
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_a.replicated_shape(), device_b.replicated_shape());

    device_a.apply(vec![save_document("note-1", 3, "Edited on device A", 5)]);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    device_a.apply(vec![save_document(
        "note-1",
        4,
        "Edited again on device A",
        6,
    )]);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);

    assert_eq!(device_b.markdown("note-1"), "Edited again on device A");
    assert_eq!(device_a.replicated_shape(), device_b.replicated_shape());
    for device in [&device_a, &device_b] {
        assert!(
            superseded_history(&device.storage).is_empty(),
            "sequential editing must not preserve a superseded body"
        );
    }
}

/// The reverse direction of the same path: the device that joined second is
/// the one editing, so the origin device has to accept a write whose revision
/// number it never issued.
#[test]
fn the_joining_device_can_edit_a_seeded_note_back_to_the_origin() {
    let directory = tempfile::tempdir().expect("temp directory");
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);

    let mut device_a = Device::with_storage(
        SqliteWorkspace::open(directory.path().join("device-a.db")).expect("open device a"),
        &server,
        "device-a",
        &clock,
    );
    device_a.apply(vec![create_note("note-1", "Shared", 1)]);
    device_a.apply(vec![save_document("note-1", 1, "Written offline", 2)]);
    device_a.connect("device-a");
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);

    let mut device_b = Device::with_storage(
        SqliteWorkspace::open(directory.path().join("device-b.db")).expect("open device b"),
        &server,
        "device-b",
        &clock,
    );
    device_b.connect("device-b");
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);

    let revision_b = device_b.revision("note-1");
    device_b.apply(vec![save_document(
        "note-1",
        revision_b,
        "Edited on device B",
        3,
    )]);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    let outcome_a = device_a.cycle();
    assert_eq!(outcome_a.status, SyncStatus::UpToDate);
    assert_eq!(outcome_a.changes.note_ids, ["note-1"]);
    assert!(!outcome_a.changes.structure_changed);

    assert_eq!(device_a.markdown("note-1"), "Edited on device B");
}

/// An edit that has not reached the log yet is invisible to the remote
/// author, so the local body stays and the incoming body is preserved to
/// history. Once the local write is pushed it carries the greater server
/// sequence and every device converges on it.
#[test]
fn an_unpushed_local_edit_wins_over_an_incoming_write_and_preserves_it() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let (mut device_a, mut device_b) = shared_note(&server, &clock);

    let revision = device_b.revision("note-shared");
    device_a.apply(vec![save_document(
        "note-shared",
        device_a.revision("note-shared"),
        "Edited on device A",
        2,
    )]);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);

    device_b.apply(vec![save_document(
        "note-shared",
        revision,
        "Edited on device B",
        2,
    )]);
    device_b.transport.script_push_fault(PushFault::Transient);
    let failed_push = device_b.cycle();
    assert!(
        matches!(failed_push.status, SyncStatus::Retrying { .. }),
        "expected the failed push to retry, got {:?}",
        failed_push.status
    );
    assert_eq!(
        device_b.markdown("note-shared"),
        "Edited on device B",
        "an unpushed local edit is never fast-forwarded over"
    );
    assert_eq!(
        superseded_history(&device_b.storage),
        [("note-shared".to_string(), "Edited on device A".to_string())],
        "the incoming body is preserved to history with provenance superseded"
    );

    device_b.advance_past(&failed_push);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_a.markdown("note-shared"), "Edited on device B");
    assert_eq!(device_a.replicated_shape(), device_b.replicated_shape());
}

fn offline_editors_reconnect(first_is_a: bool) {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let (mut device_a, mut device_b) = shared_note(&server, &clock);

    device_a.apply(vec![save_document(
        "note-shared",
        device_a.revision("note-shared"),
        "Offline edit on A",
        2,
    )]);
    device_b.apply(vec![save_document(
        "note-shared",
        device_b.revision("note-shared"),
        "Offline edit on B",
        2,
    )]);

    {
        let (first, second) = if first_is_a {
            (&mut device_a, &mut device_b)
        } else {
            (&mut device_b, &mut device_a)
        };
        assert_eq!(first.settle(), SyncStatus::UpToDate);
        assert_eq!(second.settle(), SyncStatus::UpToDate);
        assert_eq!(first.settle(), SyncStatus::UpToDate);
    }
    let second = if first_is_a { &device_b } else { &device_a };

    let winner = if first_is_a {
        "Offline edit on B"
    } else {
        "Offline edit on A"
    };
    let loser = if first_is_a {
        "Offline edit on A"
    } else {
        "Offline edit on B"
    };
    assert_eq!(
        device_a.markdown("note-shared"),
        winner,
        "the later server-ordered write wins everywhere"
    );
    assert_eq!(device_b.markdown("note-shared"), winner);
    assert_eq!(device_a.replicated_shape(), device_b.replicated_shape());
    assert_eq!(
        superseded_history(&second.storage),
        [("note-shared".to_string(), loser.to_string())],
        "the losing body is preserved on the device that outranked it"
    );
    assert_eq!(server.log_len(), 3);
}

#[test]
fn two_offline_editors_converge_when_a_reconnects_first() {
    offline_editors_reconnect(true);
}

#[test]
fn two_offline_editors_converge_when_b_reconnects_first() {
    offline_editors_reconnect(false);
}

#[test]
fn offline_edits_on_both_devices_converge_when_both_reconnect_at_once() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let (mut device_a, mut device_b) = shared_note(&server, &clock);

    device_a.apply(vec![save_document(
        "note-shared",
        device_a.revision("note-shared"),
        "Offline edit on A",
        2,
    )]);
    device_b.apply(vec![save_document(
        "note-shared",
        device_b.revision("note-shared"),
        "Offline edit on B",
        2,
    )]);
    // Both push before either pulls: each device acknowledges its own write
    // before it sees the other's, which is the ack-before-echo window.
    device_a.transport.script_pull_fault(PullFault::Transient);
    device_b.transport.script_pull_fault(PullFault::Transient);
    assert!(matches!(
        device_a.cycle().status,
        SyncStatus::Retrying { .. }
    ));
    assert!(matches!(
        device_b.cycle().status,
        SyncStatus::Retrying { .. }
    ));
    assert_eq!(server.log_len(), 3);

    assert_eq!(device_a.settle(), SyncStatus::UpToDate);
    assert_eq!(device_b.settle(), SyncStatus::UpToDate);

    assert_eq!(device_a.markdown("note-shared"), "Offline edit on B");
    assert_eq!(device_b.markdown("note-shared"), "Offline edit on B");
    assert_eq!(device_a.replicated_shape(), device_b.replicated_shape());
    assert_eq!(
        superseded_history(&device_b.storage),
        [("note-shared".to_string(), "Offline edit on A".to_string())]
    );
}

#[test]
fn three_devices_converge_across_the_ack_before_echo_window() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let (mut device_a, mut device_b) = shared_note(&server, &clock);
    let mut device_c = Device::open(&server, "device-c", &clock);
    device_c.connect("device-c");
    assert_eq!(device_c.cycle().status, SyncStatus::UpToDate);

    // B pushes and is acknowledged, but its pull fails before the echo lands.
    device_b.apply(vec![save_document(
        "note-shared",
        device_b.revision("note-shared"),
        "Edited on B",
        2,
    )]);
    device_b.transport.script_pull_fault(PullFault::Transient);
    assert!(matches!(
        device_b.cycle().status,
        SyncStatus::Retrying { .. }
    ));
    assert_eq!(server.log_len(), 2);

    // A writes concurrently and lands above B's write.
    device_a.apply(vec![save_document(
        "note-shared",
        device_a.revision("note-shared"),
        "Edited on A",
        2,
    )]);
    assert_eq!(device_a.settle(), SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 3);

    assert_eq!(device_c.settle(), SyncStatus::UpToDate);
    assert_eq!(device_b.settle(), SyncStatus::UpToDate);
    assert_eq!(device_a.settle(), SyncStatus::UpToDate);

    for device in [&device_a, &device_b, &device_c] {
        assert_eq!(device.markdown("note-shared"), "Edited on A");
    }
    assert_eq!(device_a.replicated_shape(), device_b.replicated_shape());
    assert_eq!(device_a.replicated_shape(), device_c.replicated_shape());
    assert_eq!(
        superseded_history(&device_a.storage),
        [("note-shared".to_string(), "Edited on B".to_string())],
        "A outranked B's write and preserved it"
    );
    assert!(
        superseded_history(&device_c.storage).is_empty(),
        "C applied both writes in order and superseded nothing"
    );
}

#[test]
fn log_truncated_with_a_non_empty_outbox_blocks_then_recovers_after_the_push() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let (mut device_a, mut device_b) = shared_note(&server, &clock);

    device_b.apply(vec![create_note("note-b", "Written on B", 2)]);
    device_b.transport.script_push_fault(PushFault::Transient);
    device_a.apply(vec![create_note("note-a", "Written on A", 2)]);
    assert_eq!(device_a.settle(), SyncStatus::UpToDate);
    server.compact_through(2);

    let blocked = device_b.cycle();
    assert_eq!(
        blocked_reason(&blocked.status),
        Some(BLOCKED_REASON_LOG_TRUNCATED),
        "a device with unsent work cannot be rebuilt: {:?}",
        blocked.status
    );
    assert!(blocked_detail(&blocked.status).is_some());
    assert_eq!(device_b.cursor(), 1);
    assert_eq!(server.log_len(), 1 + 1);

    device_b.advance_past(&blocked);
    let pushed = device_b.cycle();
    assert_eq!(
        pushed.status,
        SyncStatus::Rehydrating,
        "with the outbox drained the device asks to be rebuilt: {:?}",
        pushed.status
    );
    assert_eq!(server.log_len(), 3);
    assert!(
        server.latest_checkpoint_sequence().is_none(),
        "no checkpoint has been published yet"
    );
    let without_checkpoint = device_b.cycle();
    assert_eq!(
        blocked_reason(&without_checkpoint.status),
        Some("log_truncated_without_checkpoint")
    );
}

#[test]
fn oversized_pull_responses_halve_the_page_limit_until_a_page_succeeds() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    writer.apply(vec![create_note("note-1", "One", 1)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.config.pull_batch_limit = 8;
    reader.connect("device-b");
    reader.transport.script_pull_fault(PullFault::TooLarge);
    reader.transport.script_pull_fault(PullFault::TooLarge);

    let first = reader.cycle();
    assert!(matches!(first.status, SyncStatus::Retrying { .. }));
    reader.advance_past(&first);
    let second = reader.cycle();
    assert!(matches!(second.status, SyncStatus::Retrying { .. }));
    reader.advance_past(&second);
    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);
    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);

    assert_eq!(
        reader.transport.pull_limits(),
        [8, 4, 2, 8],
        "the page shrinks after every oversized answer and restores after success"
    );
    assert_eq!(reader.note_titles(), ["One"]);
}

#[test]
fn three_identical_rejections_park_the_batch_as_cloud_rejected() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Rejected", 1)]);

    for attempt in 1..=2 {
        device.transport.script_push_fault(PushFault::Rejected);
        let outcome = device.cycle();
        assert_eq!(
            blocked_reason(&outcome.status),
            Some(BLOCKED_REASON_REJECTED_BATCH),
            "attempt {attempt}: {:?}",
            outcome.status
        );
        assert!(device.blocked_reasons().is_empty());
        device.advance_past(&outcome);
    }
    device.transport.script_push_fault(PushFault::Rejected);
    let third = device.cycle();
    device.advance_past(&third);

    assert_eq!(device.blocked_reasons(), ["cloud_rejected"]);
    assert_eq!(server.log_len(), 0);
    assert!(
        !device
            .storage
            .has_pending_sync_operations()
            .expect("pending")
            || device.cycle().status != SyncStatus::UpToDate,
        "a parked batch stays visible instead of reading as up to date"
    );
}

#[test]
fn a_busy_local_database_is_a_short_retry_and_a_backend_failure_a_visible_block() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    let config = device.config.clone();
    let busy = skriuw_sync::classify_storage_failure(
        device.clock.as_ref(),
        &mut device.state.backoff,
        &config,
        &skriuw_storage::StorageError::Busy("database is locked".into()),
    );
    assert!(matches!(busy.status, SyncStatus::Retrying { .. }));
    assert!(busy.retry_at_ms.expect("retry") < clock.now_ms() + 60_000);

    let backend = skriuw_sync::classify_storage_failure(
        device.clock.as_ref(),
        &mut device.state.backoff,
        &config,
        &skriuw_storage::StorageError::Backend("disk I/O error".into()),
    );
    assert_eq!(blocked_reason(&backend.status), Some("storage_failure"));
    assert!(blocked_detail(&backend.status).is_some_and(|detail| detail.contains("disk I/O")));
    assert_eq!(
        backend.retry_at_ms,
        Some(clock.now_ms() + config.blocked_retry_delay_ms)
    );
}

#[test]
fn oversized_operations_travel_as_chunks_and_converge_on_a_second_device() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");

    let large_bytes = skriuw_domain::MAX_INLINE_SYNC_OPERATION_BYTES + 4_096;
    writer.apply(vec![create_note("note-large", "Large", 1)]);
    writer.apply(vec![save_large_document("note-large", 1, large_bytes, 2)]);
    writer.apply(vec![rename_node("note-large", "Large renamed", 3)]);

    assert_eq!(writer.settle(), SyncStatus::UpToDate);
    assert_eq!(writer.storage.blocked_sync_operations().unwrap().len(), 0);
    assert_eq!(server.operation_ids().len(), 3);
    assert!(
        server.stored_chunks() >= 2,
        "a 1.5 MiB document must occupy more than one canonical chunk"
    );

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    assert_eq!(reader.settle(), SyncStatus::UpToDate);

    let snapshot = reader.storage.bootstrap().expect("bootstrap");
    let document = snapshot
        .documents
        .iter()
        .find(|document| document.note_id == "note-large")
        .expect("chunked document reached the second device");
    assert_eq!(document.markdown.len(), large_bytes);
    assert_eq!(
        snapshot
            .nodes
            .iter()
            .find(|node| node.id == "note-large")
            .map(|node| node.title.as_str()),
        Some("Large renamed")
    );
    assert_eq!(reader.cursor(), 3);
}

fn image_bytes(length: usize) -> Vec<u8> {
    (0..length).map(|index| (index % 251) as u8).collect()
}

#[test]
fn attached_images_converge_with_verified_asset_bytes_on_a_second_device() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");

    let bytes = image_bytes(skriuw_domain::CANONICAL_CHUNK_BYTES + 4_096);
    let content_hash = writer.assets.put(&bytes);
    writer.apply(vec![create_note("note-1", "Illustrated", 1)]);
    writer.apply(vec![attach_image("image-1", "note-1", &bytes, 2)]);

    let outcome = writer.cycle();
    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 2);
    assert_eq!(
        server.stored_chunks(),
        2,
        "the asset must travel as canonical chunks"
    );
    assert_eq!(writer.storage.blocked_sync_operations().unwrap().len(), 0);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    let pulled = reader.cycle();
    assert_eq!(pulled.status, SyncStatus::UpToDate);
    assert!(pulled.changes.structure_changed);

    let snapshot = reader.storage.bootstrap().expect("bootstrap");
    let image = snapshot
        .images
        .iter()
        .find(|image| image.id == "image-1")
        .expect("attached image reached the second device");
    assert_eq!(image.note_id, "note-1");
    assert_eq!(image.content_hash, content_hash);
    assert_eq!(image.byte_size, bytes.len() as i64);
    assert_eq!(
        reader.assets.get(&content_hash),
        Some(bytes),
        "asset bytes must be stored and digest-verified on the second device"
    );
    assert_eq!(reader.cursor(), 2);
}

#[test]
fn images_attached_before_connecting_replicate_to_a_second_device() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);

    let bytes = image_bytes(64 * 1024);
    let content_hash = writer.assets.put(&bytes);
    writer.apply(vec![create_note("note-1", "Illustrated early", 1)]);
    writer.apply(vec![attach_image("image-1", "note-1", &bytes, 2)]);

    writer.connect("device-a");
    let outcome = writer.cycle();
    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 2);
    assert_eq!(writer.storage.blocked_sync_operations().unwrap().len(), 0);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);

    let snapshot = reader.storage.bootstrap().expect("bootstrap");
    let image = snapshot
        .images
        .iter()
        .find(|image| image.id == "image-1")
        .expect("pre-connect image reached the second device");
    assert_eq!(image.note_id, "note-1");
    assert_eq!(image.content_hash, content_hash);
    assert_eq!(
        reader.assets.get(&content_hash),
        Some(bytes),
        "asset bytes must be stored and digest-verified on the second device"
    );
    assert_eq!(reader.cursor(), 2);
}

#[test]
fn a_missing_image_blob_blocks_only_the_attach_operation() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);

    let bytes = image_bytes(4_096);
    writer.apply(vec![create_note("note-1", "Missing blob", 1)]);
    writer.apply(vec![attach_image("image-1", "note-1", &bytes, 2)]);
    writer.apply(vec![create_note("note-2", "Still syncs", 3)]);

    writer.connect("device-a");
    let outcome = writer.cycle();

    assert_eq!(
        blocked_reason(&outcome.status),
        Some(BLOCKED_OPERATION_REASON_ASSET_CONTENT_MISSING),
        "a parked row keeps the device out of up to date: {:?}",
        outcome.status
    );
    assert_eq!(
        outcome.retry_at_ms, None,
        "a parked row waits for the user or the bytes, not a timer"
    );
    assert_eq!(
        server.log_len(),
        2,
        "both notes must replicate around the blocked image"
    );
    let blocked = writer.storage.blocked_sync_operations().unwrap();
    assert_eq!(blocked.len(), 1);
    assert_eq!(blocked[0].reason_code, "asset_content_missing");
    assert_eq!(blocked[0].operation_type, "attach_image");

    writer.apply(vec![create_note("note-3", "Later work flows", 4)]);
    assert_eq!(
        blocked_reason(&writer.cycle().status),
        Some(BLOCKED_OPERATION_REASON_ASSET_CONTENT_MISSING)
    );
    assert_eq!(server.log_len(), 3);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);
    let snapshot = reader.storage.bootstrap().expect("bootstrap");
    assert_eq!(
        reader.note_titles(),
        ["Later work flows", "Missing blob", "Still syncs"]
    );
    assert!(
        snapshot.images.is_empty(),
        "an image with no local bytes must not replicate as metadata"
    );
}

#[test]
fn a_missing_blob_block_clears_once_the_bytes_arrive_locally() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);

    let bytes = image_bytes(4_096);
    writer.apply(vec![create_note("note-1", "Missing blob", 1)]);
    writer.apply(vec![attach_image("image-1", "note-1", &bytes, 2)]);

    writer.connect("device-a");
    assert!(matches!(writer.cycle().status, SyncStatus::Blocked { .. }));
    assert_eq!(writer.storage.blocked_sync_operations().unwrap().len(), 1);
    assert_eq!(server.log_len(), 1);

    let content_hash = writer.assets.put(&bytes);
    clock.advance(10);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);
    assert!(
        writer.storage.blocked_sync_operations().unwrap().is_empty(),
        "the block must clear on its own once the blob exists locally"
    );
    assert_eq!(server.log_len(), 2);

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    assert_eq!(reader.cycle().status, SyncStatus::UpToDate);
    let snapshot = reader.storage.bootstrap().expect("bootstrap");
    assert_eq!(
        snapshot
            .images
            .iter()
            .map(|image| image.content_hash.as_str())
            .collect::<Vec<_>>(),
        vec![content_hash.as_str()],
        "the recovered image reaches the second device"
    );
}

#[test]
fn a_user_retry_without_the_blob_stays_blocked_with_a_fresh_record() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);

    let bytes = image_bytes(4_096);
    writer.apply(vec![create_note("note-1", "Missing blob", 1)]);
    writer.apply(vec![attach_image("image-1", "note-1", &bytes, 2)]);

    writer.connect("device-a");
    assert!(matches!(writer.cycle().status, SyncStatus::Blocked { .. }));
    let first_view = writer.storage.sync_recovery_view().expect("recovery view");
    assert_eq!(first_view.blocked.len(), 1);
    let first = &first_view.blocked[0];
    assert_eq!(first.reason_code, "asset_content_missing");
    assert_eq!(first.target_id.as_deref(), Some("note-1"));

    clock.advance(10);
    writer
        .storage
        .retry_blocked_sync_operation(&first.blocked_id, clock.now_ms())
        .expect("retry the blocked operation");
    assert!(
        writer
            .storage
            .sync_recovery_view()
            .expect("recovery view")
            .blocked
            .is_empty()
    );

    assert!(matches!(writer.cycle().status, SyncStatus::Blocked { .. }));
    let second_view = writer.storage.sync_recovery_view().expect("recovery view");
    assert_eq!(
        second_view.blocked.len(),
        1,
        "the retried operation blocks again while the blob stays missing"
    );
    let second = &second_view.blocked[0];
    assert_eq!(second.reason_code, "asset_content_missing");
    assert_ne!(second.blocked_id, first.blocked_id);
    assert_eq!(
        server.log_len(),
        1,
        "the attach operation must not reach the server without its bytes"
    );
}

#[test]
fn missing_or_corrupt_asset_chunks_fail_the_pull_without_applying_the_image() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    let bytes = image_bytes(64 * 1024);
    let content_hash = writer.assets.put(&bytes);
    writer.apply(vec![create_note("note-1", "Illustrated", 1)]);
    writer.apply(vec![attach_image("image-1", "note-1", &bytes, 2)]);
    assert_eq!(writer.cycle().status, SyncStatus::UpToDate);

    server.corrupt_chunks();
    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    let corrupt = reader.cycle();
    assert!(
        matches!(
            corrupt.status,
            SyncStatus::Retrying { .. } | SyncStatus::Blocked { .. }
        ),
        "corrupt asset content must not advance the cursor: {:?}",
        corrupt.status
    );
    assert_eq!(reader.cursor(), 0);
    assert!(
        reader
            .storage
            .bootstrap()
            .expect("bootstrap")
            .images
            .is_empty()
    );
    assert_eq!(reader.assets.get(&content_hash), None);

    server.discard_chunks();
    reader.advance_past(&corrupt);
    let missing = reader.cycle();
    assert!(
        matches!(
            missing.status,
            SyncStatus::Retrying { .. } | SyncStatus::Blocked { .. }
        ),
        "missing asset content must not advance the cursor: {:?}",
        missing.status
    );
    assert_eq!(reader.cursor(), 0);
    let snapshot = reader.storage.bootstrap().expect("bootstrap");
    assert!(
        snapshot.images.is_empty(),
        "no partial image may be applied"
    );
    assert!(snapshot.nodes.is_empty(), "no partial page may be applied");
    assert_eq!(reader.assets.get(&content_hash), None);
}

#[test]
fn a_missing_chunk_fails_the_pull_instead_of_applying_partial_content() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut writer = Device::open(&server, "device-a", &clock);
    writer.connect("device-a");
    writer.apply(vec![create_note("note-large", "Large", 1)]);
    writer.apply(vec![save_large_document(
        "note-large",
        1,
        skriuw_domain::MAX_INLINE_SYNC_OPERATION_BYTES + 4_096,
        2,
    )]);
    assert_eq!(writer.settle(), SyncStatus::UpToDate);
    server.discard_chunks();

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    let outcome = reader.cycle();

    assert!(
        matches!(
            outcome.status,
            SyncStatus::Retrying { .. } | SyncStatus::Blocked { .. }
        ),
        "unresolvable content must not advance the cursor: {:?}",
        outcome.status
    );
    let snapshot = reader.storage.bootstrap().expect("bootstrap");
    assert!(
        snapshot
            .documents
            .iter()
            .all(|document| document.markdown.is_empty()),
        "no partial content may be applied"
    );
}

#[test]
fn an_unchanged_cursor_is_acknowledged_again_only_after_the_refresh_interval() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let (mut device_a, mut device_b) = shared_note(&server, &clock);
    let acknowledged = device_b.transport.acknowledge_calls();
    assert_eq!(server.acknowledged_sequence("device-b"), Some(1));

    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.transport.acknowledge_calls(), acknowledged);

    device_a.apply(vec![rename_node("note-shared", "Renamed", 2)]);
    assert_eq!(device_a.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.transport.acknowledge_calls(), acknowledged + 1);
    assert_eq!(server.acknowledged_sequence("device-b"), Some(2));

    clock.advance(ACKNOWLEDGEMENT_REFRESH_MS);
    assert_eq!(device_b.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device_b.transport.acknowledge_calls(), acknowledged + 2);
}

#[test]
fn a_restarted_session_acknowledges_its_cursor_again() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Acknowledged", 1)]);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    let acknowledged = device.transport.acknowledge_calls();

    let mut restarted = Device::with_storage(device.storage, &server, "device-a", &clock);
    assert_eq!(restarted.cycle().status, SyncStatus::UpToDate);

    assert_eq!(acknowledged, 1);
    assert_eq!(restarted.transport.acknowledge_calls(), 1);
}

/// ADR-0043 requires reading the record before every upload while the
/// workspace is not encrypted: another device can encrypt it at any moment.
#[test]
fn an_unencrypted_workspace_reads_the_encryption_record_before_every_upload() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");

    device.apply(vec![create_note("note-1", "First", 1)]);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    device.apply(vec![rename_node("note-1", "Second", 2)]);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);
    assert_eq!(device.cycle().status, SyncStatus::UpToDate);

    assert_eq!(device.transport.encryption_reads(), 2);
}

#[test]
fn a_rename_pushed_before_an_older_remote_rename_is_pulled_converges() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_note(&server, &clock);
    a.apply(vec![rename_node("note-shared", "From A", 2)]);
    b.apply(vec![rename_node("note-shared", "From B", 2)]);

    b.cycle();
    a.cycle();
    b.cycle();
    a.cycle();

    assert_eq!(a.replicated_shape(), b.replicated_shape());
    assert_eq!(a.note_titles(), vec!["From A".to_owned()]);
}

fn shared_task(title: &str, at: i64) -> WorkspaceTask {
    WorkspaceTask {
        id: "task-shared".into(),
        title: title.into(),
        status: TaskStatus::Todo,
        priority: TaskPriority::Medium,
        due_date: None,
        description: String::new(),
        tag_ids: Vec::new(),
        assignee_ids: Vec::new(),
        source: None,
        detached_at: None,
        reminder: None,
        created_at: 1,
        updated_at: at,
    }
}

fn field_write(family: usize, value: u64, at: i64) -> WorkspaceOperationEnvelope {
    WorkspaceOperationEnvelope::v1(match family {
        0 => WorkspaceOperation::RenameTag {
            id: "tag-shared".into(),
            name: format!("tag-{value}"),
        },
        1 => WorkspaceOperation::RecolorTag {
            id: "tag-shared".into(),
            color: Some(format!("#{:06x}", value % 0x00ff_ffff)),
        },
        2 => WorkspaceOperation::UpdateTask {
            task: Box::new(shared_task(&format!("Task {value}"), at)),
            document: None,
        },
        3 => WorkspaceOperation::SetNoteProperty {
            property: NoteProperty {
                note_id: "note-shared".into(),
                field: NotePropertyField {
                    id: "property-shared".into(),
                    name: "Field".into(),
                    value: VersionedNotePropertyValue::v1(NotePropertyValue::Text(format!(
                        "Value {value}"
                    ))),
                    options: Vec::new(),
                    position: 0,
                },
            },
            at,
        },
        4 => WorkspaceOperation::RenameNode {
            id: "note-shared".into(),
            title: format!("Title {value}"),
            at,
        },
        5 => WorkspaceOperation::SetNodePinned {
            id: "note-shared".into(),
            pinned: value.is_multiple_of(2),
            at,
        },
        6 => WorkspaceOperation::SetNoteCoverFullWidth {
            note_id: "note-shared".into(),
            full_width: value.is_multiple_of(2),
            at,
        },
        7 => WorkspaceOperation::SetNoteCoverTransform {
            note_id: "note-shared".into(),
            position_x: (value % 100) as f64,
            position_y: 50.0,
            zoom: 1.0,
            at,
        },
        8 => WorkspaceOperation::SetNoteCover {
            note_id: "note-shared".into(),
            image_id: Some("image-shared".into()),
            at,
        },
        9 => WorkspaceOperation::SetPrompt {
            prompt: Box::new(shared_prompt(value, at)),
        },
        10 => WorkspaceOperation::UpdateAnnotationComment {
            annotation_id: "annotation-shared".into(),
            comment_id: "comment-shared".into(),
            body_markdown: format!("Comment {value}"),
            updated_at: at,
        },
        11 if value.is_multiple_of(2) => WorkspaceOperation::ResolveAnnotation {
            id: "annotation-shared".into(),
            at,
        },
        11 => WorkspaceOperation::ReopenAnnotation {
            id: "annotation-shared".into(),
        },
        12 => WorkspaceOperation::MoveNode {
            id: "note-shared".into(),
            placement: shared_placement(value),
            at,
        },
        13 if value.is_multiple_of(2) => WorkspaceOperation::TrashSubtree {
            root_id: "note-shared".into(),
            at,
        },
        13 => WorkspaceOperation::RestoreSubtree {
            root_id: "note-shared".into(),
            placement: shared_placement(value),
            at,
        },
        _ if value.is_multiple_of(2) => WorkspaceOperation::TrashSubtree {
            root_id: "folder-1".into(),
            at,
        },
        _ => WorkspaceOperation::RestoreSubtree {
            root_id: "folder-1".into(),
            placement: NodePlacement::last(None),
            at,
        },
    })
}

fn shared_placement(value: u64) -> NodePlacement {
    NodePlacement::last(match value / 2 % 3 {
        0 => None,
        1 => Some("folder-1".into()),
        _ => Some("folder-2".into()),
    })
}

fn shared_prompt(value: u64, at: i64) -> WorkspacePrompt {
    WorkspacePrompt {
        id: "prompt-shared".into(),
        name: format!("Prompt {value}"),
        system_prompt: "Rewrite the text".into(),
        input_shape: PromptInputShape::Selection,
        parameters: PromptParameters {
            temperature_millis: None,
            max_output_bytes: 1_024,
        },
        built_in_id: None,
        created_at: 1,
        updated_at: at,
    }
}

/// Families that write without a precondition come first, the tree families
/// a device can refuse locally follow.
const FIELD_FAMILIES: usize = 13;
const ALL_FAMILIES: usize = 15;

fn shared_fields(server: &Arc<FakeServer>, clock: &Arc<FakeClock>) -> (Device, Device) {
    let (mut a, mut b) = shared_note(server, clock);
    let bytes = image_bytes(64);
    a.apply(vec![
        create_folder("folder-1", "One", 1),
        create_folder("folder-2", "Two", 1),
        field_write(9, 0, 1),
        WorkspaceOperationEnvelope::v1(WorkspaceOperation::CreateAnnotation {
            annotation: Box::new(WorkspaceAnnotation {
                id: "annotation-shared".into(),
                note_id: "note-shared".into(),
                status: AnnotationStatus::Open,
                anchor_text: "anchor".into(),
                created_at: 1,
                resolved_at: None,
                comments: vec![AnnotationComment {
                    id: "comment-shared".into(),
                    body_markdown: "Comment".into(),
                    author_id: None,
                    created_at: 1,
                    updated_at: 1,
                }],
            }),
        }),
    ]);
    a.assets.put(&bytes);
    a.apply(vec![
        WorkspaceOperationEnvelope::v1(WorkspaceOperation::CreateTag {
            tag: WorkspaceTag {
                id: "tag-shared".into(),
                name: "tag".into(),
                color: None,
                created_at: 1,
                updated_at: 1,
                created_in: None,
            },
        }),
        WorkspaceOperationEnvelope::v1(WorkspaceOperation::CreateTask {
            task: Box::new(shared_task("Task", 1)),
        }),
        field_write(3, 0, 1),
        attach_image("image-shared", "note-shared", &bytes, 1),
        WorkspaceOperationEnvelope::v1(WorkspaceOperation::SetNoteCover {
            note_id: "note-shared".into(),
            image_id: Some("image-shared".into()),
            at: 1,
        }),
    ]);
    assert_eq!(a.settle(), SyncStatus::UpToDate);
    assert_eq!(b.settle(), SyncStatus::UpToDate);
    (a, b)
}

#[test]
fn field_writes_converge_in_either_reconnect_order() {
    for family in 0..FIELD_FAMILIES {
        for first_is_a in [true, false] {
            let server = FakeServer::new(WORKSPACE);
            let clock = FakeClock::at(1_000);
            let (mut a, mut b) = shared_fields(&server, &clock);
            a.apply(vec![field_write(family, 1, 2)]);
            b.apply(vec![field_write(family, 2, 2)]);
            let (first, second) = if first_is_a {
                (&mut a, &mut b)
            } else {
                (&mut b, &mut a)
            };
            first.settle();
            second.settle();
            first.settle();
            second.settle();
            assert_eq!(
                a.replicated_shape(),
                b.replicated_shape(),
                "family {family}, a first: {first_is_a}"
            );
        }
    }
}

#[test]
fn an_ack_lost_write_still_wins_over_a_lower_sequence() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_note(&server, &clock);
    a.apply(vec![rename_node("note-shared", "From A", 2)]);
    b.apply(vec![rename_node("note-shared", "From B", 2)]);
    b.settle();
    a.transport.script_push_fault(PushFault::DropResponse);
    a.settle();
    b.settle();
    a.settle();
    assert_eq!(a.replicated_shape(), b.replicated_shape());
    assert_eq!(a.note_titles(), vec!["From A".to_owned()]);
}

struct SplitMix(u64);

impl SplitMix {
    fn next(&mut self, bound: u64) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut value = self.0;
        value = (value ^ (value >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        value = (value ^ (value >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        (value ^ (value >> 31)) % bound
    }
}

#[test]
fn random_field_edits_converge() {
    for seed in 0..500 {
        let server = FakeServer::new(WORKSPACE);
        let clock = FakeClock::at(1_000);
        let (a, b) = shared_fields(&server, &clock);
        let mut c = Device::open(&server, "device-c", &clock);
        c.connect("device-c");
        assert_eq!(c.settle(), SyncStatus::UpToDate);
        let mut devices = [a, b, c];
        let mut random = SplitMix(seed);
        for step in 0..36_u64 {
            let device = &mut devices[(step % 3) as usize];
            let family = random.next(ALL_FAMILIES as u64) as usize;
            let value = random.next(1_000);
            match device
                .storage
                .apply_operations(&[field_write(family, value, 10 + step as i64)])
            {
                Ok(_) | Err(StorageError::InvalidOperation(_) | StorageError::NotFound(_)) => {}
                Err(error) => panic!("seed {seed}: {error}"),
            }
            let device = &mut devices[random.next(3) as usize];
            match random.next(5) {
                0 | 1 => {
                    device.cycle();
                }
                2 => {
                    device.transport.script_push_fault(PushFault::DropResponse);
                    device.cycle();
                }
                3 => {
                    device.transport.script_push_fault(PushFault::Transient);
                    device.cycle();
                }
                _ => {}
            }
        }
        for _ in 0..2 {
            for device in &mut devices {
                clock.advance(120_000);
                device.settle();
            }
        }
        let shapes = devices.each_ref().map(Device::replicated_shape);
        assert_eq!(shapes[0], shapes[1], "seed {seed}");
        assert_eq!(shapes[0], shapes[2], "seed {seed}");
    }
}

fn checklist(task_id: &str, title: &str, trailer: &str) -> (serde_json::Value, String) {
    let document = serde_json::json!({
        "type": "doc",
        "content": [
            {
                "type": "check_list",
                "content": [{
                    "type": "check_item",
                    "attrs": { "checked": false, "taskId": task_id, "blockId": "block-1" },
                    "content": [{
                        "type": "paragraph",
                        "content": [{ "type": "text", "text": title }],
                    }],
                }],
            },
            { "type": "paragraph", "content": [{ "type": "text", "text": trailer }] },
        ],
    });
    (document, format!("- [ ] {title}\n\n{trailer}"))
}

impl Device {
    fn task_body(&self, title: &str, trailer: &str) -> TaskSourceDocument {
        let (document_json, markdown) = checklist("task-linked", title, trailer);
        TaskSourceDocument {
            note_id: "note-shared".into(),
            document_json,
            markdown,
            word_count: 4,
            expected_revision: self.revision("note-shared"),
        }
    }

    fn linked_task(&self) -> WorkspaceTask {
        self.storage
            .bootstrap()
            .expect("bootstrap")
            .tasks
            .into_iter()
            .find(|task| task.id == "task-linked")
            .expect("linked task")
    }

    fn update_linked_task(&self, title: &str, trailer: Option<&str>, at: i64) {
        let mut task = self.linked_task();
        task.title = title.into();
        task.updated_at = at;
        let document = trailer.map(|trailer| Box::new(self.task_body(title, trailer)));
        self.apply(vec![WorkspaceOperationEnvelope::v1(
            WorkspaceOperation::UpdateTask {
                task: Box::new(task),
                document,
            },
        )]);
    }
}

fn shared_linked_task(server: &Arc<FakeServer>, clock: &Arc<FakeClock>) -> (Device, Device) {
    let (mut a, mut b) = shared_note(server, clock);
    let mut task = shared_task("Task", 1);
    task.id = "task-linked".into();
    task.source = Some(TaskSource {
        note_id: "note-shared".into(),
        block_id: "block-1".into(),
    });
    let document = Box::new(a.task_body("Task", "start"));
    a.apply(vec![WorkspaceOperationEnvelope::v1(
        WorkspaceOperation::PromoteChecklistTask {
            task: Box::new(task),
            document,
        },
    )]);
    assert_eq!(a.settle(), SyncStatus::UpToDate);
    assert_eq!(b.settle(), SyncStatus::UpToDate);
    assert_eq!(a.replicated_shape(), b.replicated_shape());
    (a, b)
}

#[test]
fn a_task_update_with_its_line_survives_a_different_local_revision() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_linked_task(&server, &clock);
    a.apply(vec![WorkspaceOperationEnvelope::v1({
        let body = a.task_body("Task", "a longer body");
        WorkspaceOperation::SaveDocument {
            note_id: body.note_id,
            document_json: body.document_json,
            markdown: body.markdown,
            word_count: 4,
            expected_revision: body.expected_revision,
            at: 2,
        }
    })]);
    a.apply(vec![WorkspaceOperationEnvelope::v1({
        let body = a.task_body("Task", "start");
        WorkspaceOperation::SaveDocument {
            note_id: body.note_id,
            document_json: body.document_json,
            markdown: body.markdown,
            word_count: 4,
            expected_revision: body.expected_revision,
            at: 3,
        }
    })]);
    a.settle();
    b.settle();
    assert_ne!(a.revision("note-shared"), b.revision("note-shared"));
    a.update_linked_task("Renamed", Some("start"), 5);
    a.settle();
    b.settle();
    assert_eq!(a.replicated_shape(), b.replicated_shape());
    assert_eq!(b.linked_task().title, "Renamed");
}

#[test]
fn a_detach_and_a_title_change_both_survive() {
    for detach_first in [true, false] {
        let server = FakeServer::new(WORKSPACE);
        let clock = FakeClock::at(1_000);
        let (mut a, mut b) = shared_linked_task(&server, &clock);
        a.apply(vec![WorkspaceOperationEnvelope::v1(
            WorkspaceOperation::DetachTask {
                id: "task-linked".into(),
                document: None,
                at: 5,
            },
        )]);
        b.update_linked_task("Renamed", None, 5);
        let (first, second) = if detach_first {
            (&mut a, &mut b)
        } else {
            (&mut b, &mut a)
        };
        first.settle();
        second.settle();
        first.settle();
        second.settle();
        assert_eq!(
            a.replicated_shape(),
            b.replicated_shape(),
            "detach first: {detach_first}"
        );
        assert_eq!(a.linked_task().title, "Renamed");
        assert_eq!(a.linked_task().source, None);
    }
}

#[test]
fn a_losing_task_update_still_delivers_its_note_body() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_linked_task(&server, &clock);
    a.update_linked_task("From A", None, 5);
    b.update_linked_task("From B", Some("body of B"), 5);
    b.cycle();
    a.cycle();
    b.cycle();
    assert_eq!(a.replicated_shape(), b.replicated_shape());
    assert_eq!(a.linked_task().title, "From A");
    assert!(a.markdown("note-shared").contains("body of B"));
}

#[test]
fn a_deleted_task_still_takes_the_body_of_a_losing_update() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_linked_task(&server, &clock);
    a.apply(vec![WorkspaceOperationEnvelope::v1(
        WorkspaceOperation::DeleteTask {
            id: "task-linked".into(),
            document: None,
            at: 5,
        },
    )]);
    b.update_linked_task("From B", Some("body of B"), 5);
    b.cycle();
    a.cycle();
    b.cycle();
    assert_eq!(a.replicated_shape(), b.replicated_shape());
    assert!(a.markdown("note-shared").contains("body of B"));
}

#[test]
fn an_unsent_body_keeps_the_losing_carried_body_in_history() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_linked_task(&server, &clock);
    let body = a.task_body("Task", "body of A");
    a.apply(vec![WorkspaceOperationEnvelope::v1(
        WorkspaceOperation::SaveDocument {
            note_id: body.note_id,
            document_json: body.document_json,
            markdown: body.markdown,
            word_count: 4,
            expected_revision: body.expected_revision,
            at: 5,
        },
    )]);
    b.update_linked_task("From B", Some("body of B"), 5);
    b.cycle();
    a.cycle();
    b.cycle();
    assert_eq!(a.replicated_shape(), b.replicated_shape());
    assert!(a.markdown("note-shared").contains("body of A"));
    assert!(
        superseded_history(&a.storage)
            .iter()
            .any(|row| format!("{row:?}").contains("body of B"))
    );
}

#[test]
fn random_task_and_body_edits_converge() {
    for seed in 0..300 {
        let server = FakeServer::new(WORKSPACE);
        let clock = FakeClock::at(1_000);
        let (a, b) = shared_linked_task(&server, &clock);
        let mut c = Device::open(&server, "device-c", &clock);
        c.connect("device-c");
        assert_eq!(c.settle(), SyncStatus::UpToDate);
        let mut devices = [a, b, c];
        let mut random = SplitMix(seed);
        for step in 0..18_u64 {
            let device = &mut devices[(step % 3) as usize];
            let at = 10 + step as i64;
            let title = format!("Title {}", random.next(1_000));
            let trailer = format!("Body {}", random.next(1_000));
            match random.next(7) {
                0 | 1 => device.update_linked_task(&title, None, at),
                2..=4 => device.update_linked_task(&title, Some(&trailer), at),
                5 | 6 => {
                    let body = device.task_body(&title, &trailer);
                    device.apply(vec![WorkspaceOperationEnvelope::v1(
                        WorkspaceOperation::SaveDocument {
                            note_id: body.note_id,
                            document_json: body.document_json,
                            markdown: body.markdown,
                            word_count: body.word_count,
                            expected_revision: body.expected_revision,
                            at,
                        },
                    )]);
                }
                _ => {}
            }
            let device = &mut devices[random.next(3) as usize];
            match random.next(4) {
                0 | 1 => {
                    device.cycle();
                }
                2 => {
                    device.transport.script_push_fault(PushFault::DropResponse);
                    device.cycle();
                }
                _ => {}
            }
        }
        for _ in 0..2 {
            for device in &mut devices {
                clock.advance(120_000);
                device.settle();
            }
        }
        let shapes = devices.each_ref().map(Device::replicated_shape);
        assert_eq!(shapes[0], shapes[1], "seed {seed}");
        assert_eq!(shapes[0], shapes[2], "seed {seed}");
    }
}

struct RestoreBench {
    directory: tempfile::TempDir,
    server: Arc<FakeServer>,
    clock: Arc<FakeClock>,
}

impl RestoreBench {
    fn new() -> (Self, Device) {
        let bench = Self {
            directory: tempfile::tempdir().expect("temp directory"),
            server: FakeServer::new(WORKSPACE),
            clock: FakeClock::at(1_000),
        };
        let device = bench.open("live.db");
        device.connect("device-a");
        (bench, device)
    }

    fn open(&self, name: &str) -> Device {
        Device::with_storage(
            SqliteWorkspace::open(self.directory.path().join(name)).expect("open database"),
            &self.server,
            "device-a",
            &self.clock,
        )
    }

    fn back_up(&self, device: &Device, name: &str) {
        device
            .storage
            .backup_to(self.directory.path().join(name))
            .expect("back up");
    }

    fn restore(&self, backup: &str, name: &str) -> Device {
        SqliteWorkspace::restore_backup_to(
            self.directory.path().join(backup),
            self.directory.path().join(name),
        )
        .expect("restore");
        self.open(name)
    }

    fn client_sequences(&self) -> Vec<u64> {
        self.server
            .pull(WORKSPACE, 0, 512)
            .expect("pull the log")
            .operations
            .iter()
            .map(|operation| operation.client_sequence)
            .collect()
    }
}

#[test]
fn a_restored_device_pulls_before_it_pushes() {
    let (bench, mut device) = RestoreBench::new();
    for index in 1..=4 {
        device.apply(vec![create_note(&format!("note-{index}"), "Before", index)]);
        device.settle();
    }
    bench.back_up(&device, "backup.db");
    for index in 5..=8 {
        device.apply(vec![create_note(&format!("note-{index}"), "After", index)]);
        device.settle();
    }
    drop(device);
    let mut restored = bench.restore("backup.db", "restored.db");
    restored.apply(vec![create_note("note-new", "New", 20)]);
    assert_eq!(restored.settle(), SyncStatus::UpToDate);
    assert_eq!(restored.note_titles().len(), 9);
    assert!(restored.blocked_reasons().is_empty());
    assert_eq!(bench.client_sequences(), (1..=9).collect::<Vec<_>>());
}

#[test]
fn a_row_that_was_coalesced_after_the_backup_does_not_stop_the_pull() {
    let (bench, mut device) = RestoreBench::new();
    device.apply(vec![create_note("note-1", "start", 1)]);
    device.settle();
    device.apply(vec![save_document("note-1", 1, "a", 2)]);
    bench.back_up(&device, "backup.db");
    device.apply(vec![save_document("note-1", 2, "ab", 3)]);
    device.settle();
    let sent = device.cursor();
    drop(device);
    let mut restored = bench.restore("backup.db", "restored.db");
    assert_eq!(restored.settle(), SyncStatus::UpToDate);
    assert_eq!(restored.markdown("note-1"), "ab");
    assert_eq!(restored.cursor(), sent);
}

#[test]
fn text_typed_right_after_a_restore_never_joins_an_old_row() {
    let (bench, mut device) = RestoreBench::new();
    device.apply(vec![create_note("note-1", "start", 1)]);
    device.settle();
    device.apply(vec![save_document("note-1", 1, "a", 2)]);
    bench.back_up(&device, "backup.db");
    device.settle();
    drop(device);
    let mut restored = bench.restore("backup.db", "restored.db");
    restored.apply(vec![save_document("note-1", 2, "typed later", 9)]);
    assert_eq!(restored.settle(), SyncStatus::UpToDate);
    assert_eq!(restored.markdown("note-1"), "typed later");
    assert_eq!(bench.client_sequences(), [1, 2, 3]);
}

#[test]
fn a_restored_device_takes_its_counter_from_the_acknowledge() {
    let (bench, mut device) = RestoreBench::new();
    device.apply(vec![create_note("note-1", "start", 1)]);
    device.settle();
    device.apply(vec![save_document("note-1", 1, "unsent body", 2)]);
    bench.back_up(&device, "backup.db");
    device.settle();
    for index in 3..=8 {
        device.apply(vec![rename_node(
            "note-1",
            &format!("Title {index}"),
            index,
        )]);
        device.settle();
    }
    let archive = device.storage.export_archive(9).expect("archive");
    bench
        .server
        .forge_plaintext_checkpoint(&archive, device.cursor());
    bench.server.compact_through(device.cursor());
    drop(device);

    let mut restored = bench.restore("backup.db", "restored.db");
    restored.settle_until_blocked();
    assert_ne!(
        restored
            .storage
            .sync_connection()
            .expect("connection")
            .map(|connection| connection.restored),
        Some(true),
        "the Worker's last client sequence ends the restore"
    );
    assert!(
        superseded_history(&restored.storage)
            .iter()
            .any(|(_, markdown)| markdown == "unsent body")
    );
    restored.apply(vec![rename_node("note-1", "Nine", 20)]);
    restored.settle_until_blocked();
    assert_eq!(restored.note_titles(), ["Nine"]);
    let tail = bench
        .server
        .pull(WORKSPACE, bench.server.compacted_through(), 10)
        .expect("pull the tail");
    assert_eq!(
        tail.operations
            .iter()
            .map(|operation| operation.client_sequence)
            .collect::<Vec<_>>(),
        [9],
        "the next write continues after the Worker's count"
    );
}

#[test]
fn a_restore_behind_the_compaction_floor_keeps_its_text() {
    let (bench, mut device) = RestoreBench::new();
    device.apply(vec![create_note("note-1", "start", 1)]);
    device.settle();
    device.apply(vec![save_document("note-1", 1, "unsent body", 2)]);
    bench.back_up(&device, "backup.db");
    device.settle();
    for index in 3..=8 {
        device.apply(vec![rename_node(
            "note-1",
            &format!("Title {index}"),
            index,
        )]);
        device.settle();
    }
    let archive = device.storage.export_archive(9).expect("archive");
    bench
        .server
        .forge_plaintext_checkpoint(&archive, device.cursor());
    bench.server.compact_through(device.cursor());
    drop(device);
    bench.server.set_worker_contract(None);

    let mut restored = bench.restore("backup.db", "restored.db");
    let status = restored.settle_until_blocked();
    assert_eq!(
        blocked_reason(&status),
        Some(BLOCKED_REASON_RESTORED_BACKUP_WAITING),
        "a Worker that reports nothing leaves the restore waiting"
    );
    assert_eq!(restored.transport.push_calls(), 0);
    assert_eq!(restored.blocked_reasons(), ["restored_backup"]);
    assert!(
        superseded_history(&restored.storage)
            .iter()
            .any(|(_, markdown)| markdown == "unsent body")
    );
    assert_eq!(restored.note_titles(), ["Title 8"]);

    assert!(restored.storage.finish_restore(Some(8)).expect("finish"));
    restored.apply(vec![rename_node("note-1", "Nine", 20)]);
    restored.cycle();
    let last = bench
        .server
        .pull(WORKSPACE, bench.server.compacted_through(), 10)
        .expect("pull the tail");
    assert_eq!(last.operations.len(), 1);
    assert_eq!(last.operations[0].client_sequence, 9);
}

#[test]
fn a_second_restore_before_the_first_finished_is_safe() {
    let (bench, mut device) = RestoreBench::new();
    device.apply(vec![create_note("note-1", "one", 1)]);
    device.settle();
    bench.back_up(&device, "first.db");
    device.apply(vec![create_note("note-2", "two", 2)]);
    device.settle();
    drop(device);
    let mut once = bench.restore("first.db", "once.db");
    once.apply(vec![create_note("note-3", "three", 3)]);
    once.transport.script_pull_fault(PullFault::Transient);
    once.cycle();
    bench.back_up(&once, "second.db");
    drop(once);
    let mut twice = bench.restore("second.db", "twice.db");
    assert_eq!(twice.settle(), SyncStatus::UpToDate);
    assert_eq!(twice.note_titles(), ["one", "three", "two"]);
    assert_eq!(bench.client_sequences(), [1, 2, 3]);
}

fn exchange(a: &mut Device, b: &mut Device) {
    for _ in 0..2 {
        a.settle();
        b.settle();
    }
}

fn sibling_order(device: &Device) -> Vec<String> {
    device
        .storage
        .bootstrap()
        .expect("bootstrap")
        .nodes
        .into_iter()
        .filter(|node| node.parent_id.is_none())
        .map(|node| node.id)
        .collect()
}

#[test]
#[ignore = "known limit: sibling order is relative to anchors each device ranks itself"]
fn sibling_order_of_two_concurrent_moves_diverges() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_note(&server, &clock);
    a.apply(vec![
        create_note("note-1", "One", 1),
        create_note("note-2", "Two", 1),
    ]);
    exchange(&mut a, &mut b);
    let to_front = |id: &str| {
        WorkspaceOperationEnvelope::v1(WorkspaceOperation::MoveNode {
            id: id.into(),
            placement: NodePlacement {
                parent_id: None,
                position: NodePosition::First,
            },
            at: 5,
        })
    };
    a.apply(vec![to_front("note-1")]);
    b.apply(vec![to_front("note-2")]);
    exchange(&mut a, &mut b);
    assert_ne!(sibling_order(&a), sibling_order(&b));
}

#[test]
#[ignore = "known limit: each device refuses the move that closes the cycle"]
fn two_moves_that_form_a_cycle_diverge() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_fields(&server, &clock);
    a.apply(vec![move_into("folder-1", "folder-2", 5)]);
    b.apply(vec![move_into("folder-2", "folder-1", 5)]);
    exchange(&mut a, &mut b);
    assert_ne!(a.replicated_shape(), b.replicated_shape());
}

#[test]
#[ignore = "known limit: a reorder must name every property the device holds"]
fn a_reorder_next_to_a_new_property_diverges() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_fields(&server, &clock);
    let property = |id: &str, position: i64| {
        let mut write = field_write(3, 1, 5);
        if let WorkspaceOperation::SetNoteProperty { property, .. } = &mut write.operation {
            property.field.id = id.into();
            property.field.position = position;
        }
        write
    };
    a.apply(vec![property("property-two", 1)]);
    exchange(&mut a, &mut b);
    a.apply(vec![WorkspaceOperationEnvelope::v1(
        WorkspaceOperation::ReorderNoteProperties {
            note_id: "note-shared".into(),
            ordered_property_ids: vec!["property-two".into(), "property-shared".into()],
            at: 6,
        },
    )]);
    b.apply(vec![property("property-three", 2)]);
    exchange(&mut a, &mut b);
    assert_ne!(a.replicated_shape(), b.replicated_shape());
}

#[test]
#[ignore = "known limit: a detached task no longer follows the line it came from"]
fn a_detach_next_to_a_body_edit_can_keep_two_titles() {
    let server = FakeServer::new(WORKSPACE);
    let clock = FakeClock::at(1_000);
    let (mut a, mut b) = shared_linked_task(&server, &clock);
    a.apply(vec![WorkspaceOperationEnvelope::v1(
        WorkspaceOperation::DetachTask {
            id: "task-linked".into(),
            document: None,
            at: 5,
        },
    )]);
    b.update_linked_task("From B", Some("body of B"), 5);
    let body = b.task_body("Later title", "later body");
    b.apply(vec![WorkspaceOperationEnvelope::v1(
        WorkspaceOperation::SaveDocument {
            note_id: body.note_id,
            document_json: body.document_json,
            markdown: body.markdown,
            word_count: body.word_count,
            expected_revision: body.expected_revision,
            at: 6,
        },
    )]);
    b.settle();
    exchange(&mut a, &mut b);
    assert_ne!(a.linked_task().title, b.linked_task().title);
}

fn local_calendar(id: &str, name: &str) -> WorkspaceOperationEnvelope {
    WorkspaceOperationEnvelope::v1(WorkspaceOperation::CreateCalendar(
        skriuw_domain::CreateCalendar {
            calendar: skriuw_domain::WorkspaceCalendar {
                id: id.into(),
                name: name.into(),
                color: "green".into(),
                default_zone: "Europe/Amsterdam".into(),
                default_reminders: vec![],
                created_at: 1,
                updated_at: 1,
            },
        },
    ))
}

fn local_event(id: &str, calendar_id: &str, title: &str) -> WorkspaceOperationEnvelope {
    let event: skriuw_domain::CalendarEvent = serde_json::from_value(serde_json::json!({
        "id": id, "calendarId": calendar_id, "uid": format!("{id}@skriuw.com"),
        "seriesId": null, "originalStart": null, "splitFrom": null,
        "time": {"start": {"kind": "date", "date": "2026-12-01"},
                 "end": {"kind": "date", "date": "2026-12-02"},
                 "rrule": null, "rdates": [], "exdates": []},
        "details": {"title": title, "location": "", "description": "", "reminders": [],
                    "transparency": "busy"},
        "status": {"status": "confirmed"}, "link": {"noteId": null, "taskId": null},
        "createdAt": 1, "updatedAt": 1
    }))
    .expect("event");
    WorkspaceOperationEnvelope::v1(WorkspaceOperation::CreateCalendarEvent(
        skriuw_domain::CreateCalendarEvent {
            event: Box::new(event),
        },
    ))
}

fn calendar_names(device: &Device) -> Vec<String> {
    device
        .storage
        .bootstrap()
        .expect("bootstrap")
        .calendars
        .into_iter()
        .map(|calendar| calendar.name)
        .collect()
}

#[test]
fn held_calendars_replicate_when_the_gate_opens() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    server.set_worker_contract(Some(2));
    let mut author = Device::open(&server, "device-a", &clock);
    author.apply(vec![
        create_note("note-1", "Diary", 1),
        local_calendar("cal-home", "Home"),
        local_event("event-1", "cal-home", "Birthday"),
    ]);
    author.connect("device-a");
    assert_eq!(author.settle(), SyncStatus::UpToDate);
    clock.advance(ACKNOWLEDGEMENT_REFRESH_MS + 1);
    assert_eq!(author.settle(), SyncStatus::UpToDate);
    assert_eq!(
        server.log_len(),
        3,
        "the note, one calendar create and one import"
    );
    clock.advance(ACKNOWLEDGEMENT_REFRESH_MS + 1);
    assert_eq!(author.settle(), SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 3, "a second opening sends nothing");

    let mut reader = Device::open(&server, "device-b", &clock);
    reader.connect("device-b");
    assert_eq!(reader.settle(), SyncStatus::UpToDate);
    assert_eq!(calendar_names(&reader), ["Home"]);
}

#[test]
fn a_locked_gate_refuses_calendar_writes_and_note_edits_still_sync() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    assert_eq!(device.settle(), SyncStatus::UpToDate);
    let refused = device
        .storage
        .apply_operations(&[local_calendar("cal-home", "Home")]);
    assert!(
        matches!(refused, Err(StorageError::InvalidOperation(_))),
        "{refused:?}"
    );
    device.apply(vec![create_note("note-1", "Still syncing", 1)]);
    assert_eq!(device.settle(), SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
}

#[test]
fn a_full_cloud_keeps_changes_queued_and_uploads_them_once_there_is_room() {
    let clock = FakeClock::at(1_000);
    let server = FakeServer::new(WORKSPACE);
    let mut device = Device::open(&server, "device-a", &clock);
    device.connect("device-a");
    device.apply(vec![create_note("note-1", "Waits for room", 1)]);

    for _ in 0..6 {
        device.transport.script_push_fault(PushFault::QuotaExceeded);
        let outcome = device.cycle();
        assert!(
            matches!(&outcome.status, SyncStatus::Blocked { reason, .. } if reason == "quota_exceeded"),
            "{:?}",
            outcome.status
        );
        device.advance_past(&outcome);
    }
    assert_eq!(device.storage.blocked_sync_operations().unwrap().len(), 0);

    let outcome = device.cycle();
    assert_eq!(outcome.status, SyncStatus::UpToDate);
    assert_eq!(server.log_len(), 1);
}
