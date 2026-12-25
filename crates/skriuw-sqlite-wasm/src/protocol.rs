use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use skriuw_domain::{
    NoteLockKind, NoteLockState, OperationAck, SearchHit, SearchIndexStatus, WorkspaceArchive,
    WorkspaceDelta, WorkspaceDocument, WorkspaceOperationEnvelope, WorkspaceSnapshot,
};
use skriuw_sync::{RemoteChangeSet, SyncStatus};

pub const WORKER_PROTOCOL_VERSION: u16 = 1;
pub const MAX_SYNC_TOKEN_BYTES: usize = skriuw_sync::MAX_SESSION_TOKEN_BYTES;
pub const MAX_SYNC_IDENTIFIER_BYTES: usize = 128;
pub const MAX_SYNC_BASE_URL_BYTES: usize = skriuw_sync::MAX_CLOUD_BASE_URL_BYTES;
pub const MAX_REQUEST_BYTES: usize = 16 * 1024 * 1024;
pub const MAX_OPERATIONS_PER_REQUEST: usize = 64;
pub const MAX_BATCHES_PER_REQUEST: usize = 64;
pub const MAX_QUERY_BYTES: usize = 4 * 1024;
pub const MAX_LAYOUT_BYTES: usize = 256 * 1024;
pub const MAX_EXPANDED_FOLDER_IDS: usize = 100_000;
pub const MAX_DATABASE_NAME_BYTES: usize = 128;
pub const MAX_ASSET_CHUNK_BYTES: usize = 1024 * 1024;
pub const MAX_ASSET_BYTES: u64 = 128 * 1024 * 1024;
pub const MAX_DELTA_IDS_PER_REQUEST: usize = 4_096;
pub const MAX_RECOVERY_CODE_BYTES: usize = 128;
pub const RECOVERY_CODE_ENTROPY_BYTES: usize = 20;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserWorkerRequest {
    pub protocol_version: u16,
    pub request_id: u64,
    #[serde(flatten)]
    pub command: BrowserWorkerCommand,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    content = "payload",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum BrowserWorkerCommand {
    Initialize {
        database_name: String,
    },
    Bootstrap,
    LoadSidebarExpansion,
    SaveSidebarExpansion {
        folder_ids: Vec<String>,
    },
    LoadPaneLayout,
    SavePaneLayout {
        layout_json: String,
    },
    ApplyOperations {
        operations: Vec<WorkspaceOperationEnvelope>,
    },
    ApplyOperationBatches {
        batches: Vec<Vec<WorkspaceOperationEnvelope>>,
    },
    Search {
        #[serde(default)]
        note_ids: Option<Vec<String>>,
        query: String,
        limit: usize,
    },
    SearchIndexStatus,
    RebuildSearchIndex,
    ExportArchive {
        exported_at: i64,
    },
    ReplaceFromArchive {
        archive: Box<WorkspaceArchive>,
    },
    IntegrityCheck,
    ReadWorkspaceDelta {
        ids: Vec<String>,
    },
    ReadCalendarRange {
        from: String,
        to: String,
        zone: String,
    },
    ReadCalendarEvent {
        event_id: String,
    },
    CalendarConnections,
    SaveCalendarConnection {
        connection: skriuw_domain::CalendarConnection,
    },
    DeleteCalendarConnection {
        id: String,
    },
    GoogleCalendarList {
        connection_id: String,
        items: Vec<serde_json::Value>,
        now: i64,
    },
    MirrorCalendars {
        connection_id: String,
    },
    GoogleCalendarEvents {
        calendar: skriuw_domain::MirrorCalendar,
        full: bool,
        items: Vec<serde_json::Value>,
        sync_token: Option<String>,
        now: i64,
    },
    PlanGoogleWrite {
        change: skriuw_calendar_io::GoogleCalendarWrite,
    },
    PlanGoogleRead {
        event_id: String,
    },
    PlanCalendarSplit {
        series_id: String,
        at: String,
        tail: Box<skriuw_domain::CalendarEvent>,
        now: i64,
    },
    ReadCalendarFile {
        contents: String,
        now: i64,
    },
    WriteCalendarFile {
        calendar_id: String,
        name: String,
        now: i64,
    },
    SyncConnection,
    SyncConnect {
        token: String,
        base_url: String,
        workspace_id: String,
        device_id: String,
    },
    SyncDisconnect,
    SyncStatus,
    SyncCycle,
    /// Interrupts the in-flight or next queued cycle so a local commit queued
    /// behind it is served promptly; the scheduler runs the cycle again.
    SyncInterrupt,
    /// Clears durable retry delays and the backoff before the next cycle,
    /// like the desktop coordinator's refresh request.
    SyncRefresh,
    SyncEncryptionState,
    /// What this device can read and what its peers report.
    ReadSyncCapability,
    /// The changes parked because they cannot upload, for the recovery list.
    ListBlockedSyncOperations,
    RetryBlockedSyncOperation {
        blocked_id: String,
        now_ms: i64,
    },
    DiscardBlockedSyncOperation {
        blocked_id: String,
        now_ms: i64,
    },
    /// The user accepted that devices on an older release pause.
    AcceptOlderDevicePause {
        now_ms: i64,
    },
    /// Turns on end-to-end encryption with entropy the page supplied from
    /// `crypto.getRandomValues`, so no random-number source enters the
    /// shared crates.
    EnableSyncEncryption {
        entropy: Vec<u8>,
    },
    UnlockSyncEncryption {
        recovery_code: String,
    },
    NoteLockState {
        now_ms: i64,
    },
    /// Sets up note locking with entropy the page supplied from
    /// `crypto.getRandomValues`: the content key, the recovery code, and the
    /// KDF salt.
    ConfigureNoteLock {
        kind: NoteLockKind,
        secret: String,
        #[serde(default)]
        hint: Option<String>,
        entropy: Vec<u8>,
        now_ms: i64,
    },
    UnlockNoteLock {
        secret: String,
        now_ms: i64,
    },
    RecoverNoteLock {
        recovery_code: String,
        kind: NoteLockKind,
        secret: String,
        #[serde(default)]
        hint: Option<String>,
        now_ms: i64,
    },
    ChangeNoteLockSecret {
        kind: NoteLockKind,
        secret: String,
        #[serde(default)]
        hint: Option<String>,
        now_ms: i64,
    },
    RelockNoteLock,
    /// Appends one chunk of a locally added media blob to the sync asset
    /// store, so the operation that references it can be pushed. Chunks
    /// arrive in order; the last one is digest-verified before it lands.
    WriteAssetChunk {
        content_hash: String,
        mime_type: String,
        offset: u64,
        total_size: u64,
        bytes: Vec<u8>,
    },
    /// Reads one chunk of a replicated media blob so the renderer can copy
    /// pulled bytes into its own media store.
    ReadAssetChunk {
        content_hash: String,
        mime_type: String,
        offset: u64,
        length: u64,
    },
    ReadLockedDocuments {
        #[serde(default)]
        note_ids: Option<Vec<String>>,
    },
    RemoveNoteLock {
        now_ms: i64,
    },
    Close,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserWorkerResponse {
    pub protocol_version: u16,
    pub request_id: u64,
    #[serde(flatten)]
    pub outcome: BrowserWorkerOutcome,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", content = "value", rename_all = "snake_case")]
pub enum BrowserWorkerOutcome {
    Ok(BrowserWorkerValue),
    Error(BrowserStorageError),
}

/// A bootstrap snapshot held as the `WorkspaceSnapshot` JSON the storage
/// adapter encoded, so the worker response embeds it without encoding the
/// document bodies a second time.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(transparent)]
pub struct EncodedSnapshot(Box<RawValue>);

impl EncodedSnapshot {
    pub fn from_json(json: String) -> Result<Self, serde_json::Error> {
        RawValue::from_string(json).map(Self)
    }

    pub fn decode(&self) -> Result<WorkspaceSnapshot, serde_json::Error> {
        serde_json::from_str(self.0.get())
    }
}

impl PartialEq for EncodedSnapshot {
    fn eq(&self, other: &Self) -> bool {
        self.0.get() == other.0.get()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum BrowserWorkerValue {
    Ready,
    Bootstrap(EncodedSnapshot),
    SidebarExpansion(Option<Vec<String>>),
    PaneLayout(Option<String>),
    Operation(OperationAck),
    OperationBatches(Vec<BatchOutcome>),
    Search(Vec<SearchHit>),
    SearchIndex(SearchIndexStatus),
    Archive(Box<WorkspaceArchive>),
    ImportSummary(BrowserImportSummary),
    Integrity(BrowserIntegrityReport),
    WorkspaceDelta(Box<WorkspaceDelta>),
    CalendarRange(Box<skriuw_domain::CalendarRange>),
    CalendarEvent(Option<Box<skriuw_domain::CalendarEventDetail>>),
    CalendarConnections(Vec<skriuw_domain::CalendarConnection>),
    MirrorCalendars(Vec<skriuw_domain::MirrorCalendar>),
    GoogleWritePlan(Box<skriuw_calendar_io::WritePlan>),
    CalendarSplit(Box<skriuw_domain::SplitCalendarSeries>),
    CalendarEvents(Vec<skriuw_domain::CalendarEvent>),
    CalendarFile(String),
    SyncConnection(Option<BrowserSyncConnection>),
    SyncStatus(SyncStatus),
    SyncCycle(BrowserSyncCycleReport),
    SyncEncryptionState(BrowserSyncEncryptionState),
    SyncRecoveryCode(String),
    SyncCapability(skriuw_domain::SyncCapabilityView),
    SyncRecovery(skriuw_domain::SyncRecoveryView),
    NoteLockState(NoteLockState),
    NoteLockRecoveryCode(String),
    LockedDocuments(Vec<WorkspaceDocument>),
    AssetWrite(BrowserAssetWrite),
    AssetChunk(Option<BrowserAssetChunk>),
    Unit,
    Closed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserAssetWrite {
    pub complete: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserAssetChunk {
    pub total_size: u64,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSyncConnection {
    pub workspace_id: String,
    pub device_id: String,
    pub observed_server_sequence: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSyncCycleReport {
    pub status: SyncStatus,
    pub retry_at_ms: Option<i64>,
    pub changes: RemoteChangeSet,
}

/// What the settings surface renders about a workspace's encryption. Key
/// material is deliberately absent: it stays in the worker's database.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSyncEncryptionState {
    pub enabled: bool,
    pub linked: bool,
    pub key_id: Option<String>,
    pub sealed_checkpoint_at: Option<i64>,
}

/// One bounded content transfer observed by the browser sync transport,
/// posted out-of-band so long checkpoint hydrations stay visible while the
/// worker request is still in flight.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserSyncProgress {
    pub phase: BrowserSyncProgressPhase,
    pub transferred_chunks: u64,
    pub transferred_bytes: u64,
    pub expected_chunks: Option<u64>,
    pub expected_bytes: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BrowserSyncProgressPhase {
    Hydrating,
    Downloading,
    Uploading,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", content = "value", rename_all = "snake_case")]
pub enum BatchOutcome {
    Ok(OperationAck),
    Error(BrowserStorageError),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserImportSummary {
    pub nodes: usize,
    pub documents: usize,
    pub history_items: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserIntegrityReport {
    pub healthy: bool,
    pub issues: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BrowserStorageErrorCode {
    UnsupportedBrowser,
    OpfsDenied,
    CrossOriginIsolationUnavailable,
    QuotaExceeded,
    MigrationFailed,
    DatabaseTooNew,
    CorruptDatabase,
    AlreadyOpen,
    OpenFailed,
    WorkerCrashed,
    InvalidRequest,
    UnsupportedProtocol,
    Conflict,
    NotFound,
    AlreadyExists,
    Backend,
    NotReady,
    AlreadyInitialized,
    ShuttingDown,
    Shutdown,
    TimedOut,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStorageError {
    pub code: BrowserStorageErrorCode,
    pub message: String,
    pub recovery: String,
    pub terminal: bool,
}

impl BrowserStorageError {
    pub(crate) fn new(
        code: BrowserStorageErrorCode,
        message: impl Into<String>,
        recovery: impl Into<String>,
        terminal: bool,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            recovery: recovery.into(),
            terminal,
        }
    }

    #[must_use]
    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(
            BrowserStorageErrorCode::InvalidRequest,
            message,
            "Correct the request and retry.",
            false,
        )
    }
}

impl BrowserWorkerResponse {
    #[must_use]
    pub fn success(request_id: u64, value: BrowserWorkerValue) -> Self {
        Self {
            protocol_version: WORKER_PROTOCOL_VERSION,
            request_id,
            outcome: BrowserWorkerOutcome::Ok(value),
        }
    }

    #[must_use]
    pub fn failure(request_id: u64, error: BrowserStorageError) -> Self {
        Self {
            protocol_version: WORKER_PROTOCOL_VERSION,
            request_id,
            outcome: BrowserWorkerOutcome::Error(error),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn initialization_wire_shape_matches_the_typescript_bridge() {
        let request = BrowserWorkerRequest {
            protocol_version: WORKER_PROTOCOL_VERSION,
            request_id: 17,
            command: BrowserWorkerCommand::Initialize {
                database_name: "workspace.sqlite3".into(),
            },
        };
        let json = serde_json::to_value(request).expect("serialize request");
        assert_eq!(json["protocolVersion"], WORKER_PROTOCOL_VERSION);
        assert_eq!(json["requestId"], 17);
        assert_eq!(json["kind"], "initialize");
        assert_eq!(json["payload"]["databaseName"], "workspace.sqlite3");
    }

    #[test]
    fn response_wire_shape_has_one_terminal_outcome() {
        let response = BrowserWorkerResponse::success(29, BrowserWorkerValue::Ready);
        let json = serde_json::to_value(response).expect("serialize response");
        assert_eq!(json["protocolVersion"], WORKER_PROTOCOL_VERSION);
        assert_eq!(json["requestId"], 29);
        assert_eq!(json["status"], "ok");
        assert_eq!(json["value"]["kind"], "ready");
    }
}
