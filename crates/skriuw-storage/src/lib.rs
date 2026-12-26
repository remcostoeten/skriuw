use std::{collections::BTreeSet, fmt, sync::Arc};

use skriuw_domain::{
    CalendarConnection, CalendarEvent, CalendarEventDetail, CalendarRange, EmbeddedChunk,
    EmbeddingSource, HistoryHeader, MirrorCalendar, MirrorEventRef, MirrorPage, NoteLockKind,
    NoteLockState, OperationAck, ReplicatedWorkspaceOperation, SearchHit, SearchIndexStatus,
    SemanticCoverage, SyncAcceptedOperation, SyncConflictReason, SyncPushRequest, WorkspaceArchive,
    WorkspaceDelta, WorkspaceDocument, WorkspaceOperation, WorkspaceOperationEnvelope,
    WorkspaceSnapshot,
};
use thiserror::Error;

pub const MAX_DIAGNOSTIC_MESSAGE_BYTES: usize = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiagnosticContext {
    Runtime,
    Storage,
    Sync,
    History,
    Backup,
    Recovery,
    Integrity,
}

impl DiagnosticContext {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Runtime => "runtime",
            Self::Storage => "storage",
            Self::Sync => "sync",
            Self::History => "history",
            Self::Backup => "backup",
            Self::Recovery => "recovery",
            Self::Integrity => "integrity",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiagnosticCategory {
    Unavailable,
    InvalidInput,
    NotFound,
    Conflict,
    AlreadyExists,
    Backend,
    Internal,
}

impl DiagnosticCategory {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Unavailable => "unavailable",
            Self::InvalidInput => "invalid_input",
            Self::NotFound => "not_found",
            Self::Conflict => "conflict",
            Self::AlreadyExists => "already_exists",
            Self::Backend => "backend",
            Self::Internal => "internal",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diagnostic {
    pub context: DiagnosticContext,
    pub category: DiagnosticCategory,
    message: String,
}

impl Diagnostic {
    #[must_use]
    pub fn new(
        context: DiagnosticContext,
        category: DiagnosticCategory,
        message: impl AsRef<str>,
    ) -> Self {
        Self {
            context,
            category,
            message: bounded_diagnostic_message(message.as_ref()),
        }
    }

    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }
}

impl fmt::Display for Diagnostic {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "{}.{}: {}",
            self.context.as_str(),
            self.category.as_str(),
            self.message
        )
    }
}

impl std::error::Error for Diagnostic {}

fn bounded_diagnostic_message(message: &str) -> String {
    let mut bounded = String::with_capacity(message.len().min(MAX_DIAGNOSTIC_MESSAGE_BYTES));
    let mut previous_was_space = true;
    for character in message.chars() {
        let is_space = character.is_whitespace() || character.is_control();
        if is_space && previous_was_space {
            continue;
        }
        let character = if is_space { ' ' } else { character };
        if bounded.len() + character.len_utf8() > MAX_DIAGNOSTIC_MESSAGE_BYTES {
            break;
        }
        bounded.push(character);
        previous_was_space = is_space;
    }
    while bounded.ends_with(' ') {
        bounded.pop();
    }
    if bounded.is_empty() {
        "operation failed".into()
    } else {
        bounded
    }
}

#[derive(Debug, Clone, Error)]
pub enum StorageError {
    #[error("unsupported workspace protocol version {0}")]
    UnsupportedProtocol(u16),
    #[error("entity not found: {0}")]
    NotFound(String),
    #[error("revision conflict for {id}: expected {expected}, current {current}")]
    RevisionConflict {
        id: String,
        expected: i64,
        current: i64,
    },
    #[error("invalid workspace operation: {0}")]
    InvalidOperation(String),
    #[error("target already exists: {0}")]
    AlreadyExists(String),
    #[error("storage backend failed: {0}")]
    Backend(String),
    /// The database is locked by another connection; the same call succeeds
    /// when retried shortly.
    #[error("storage backend is busy: {0}")]
    Busy(String),
    /// A leased sync batch cannot be blocked because a row in it may already be
    /// server-visible; release the batch with retry instead.
    #[error("leased sync batch must be released instead of blocked: {0}")]
    ReleaseRequired(String),
}

impl StorageError {
    #[must_use]
    pub fn diagnostic(&self, context: DiagnosticContext) -> Diagnostic {
        match self {
            Self::UnsupportedProtocol(version) => Diagnostic::new(
                context,
                DiagnosticCategory::InvalidInput,
                format!("unsupported workspace protocol version {version}"),
            ),
            Self::NotFound(_) => Diagnostic::new(
                context,
                DiagnosticCategory::NotFound,
                "requested entity was not found",
            ),
            Self::RevisionConflict {
                expected, current, ..
            } => Diagnostic::new(
                context,
                DiagnosticCategory::Conflict,
                format!("revision conflict: expected {expected}, current {current}"),
            ),
            Self::InvalidOperation(_) => Diagnostic::new(
                context,
                DiagnosticCategory::InvalidInput,
                "workspace operation is invalid",
            ),
            Self::AlreadyExists(_) => Diagnostic::new(
                context,
                DiagnosticCategory::AlreadyExists,
                "target already exists",
            ),
            Self::Backend(_) => Diagnostic::new(
                context,
                DiagnosticCategory::Backend,
                "storage backend failed",
            ),
            Self::Busy(_) => Diagnostic::new(
                context,
                DiagnosticCategory::Unavailable,
                "storage backend is busy",
            ),
            Self::ReleaseRequired(_) => Diagnostic::new(
                context,
                DiagnosticCategory::Conflict,
                "leased sync batch must be released instead of blocked",
            ),
        }
    }
}

pub trait WorkspaceStorage: Send + Sync {
    fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError>;

    /// Content hashes of every attached image, for media cleanup. Adapters
    /// with a cheaper query than a full bootstrap override it.
    fn referenced_image_hashes(&self) -> Result<BTreeSet<String>, StorageError> {
        Ok(self
            .bootstrap()?
            .images
            .into_iter()
            .map(|image| image.content_hash)
            .collect())
    }

    /// The same snapshot as [`WorkspaceStorage::bootstrap`], already encoded
    /// as `WorkspaceSnapshot` JSON for a renderer boundary. An adapter that
    /// stores document bodies as JSON text can copy them into the output
    /// without parsing them first.
    fn bootstrap_json(&self) -> Result<String, StorageError> {
        serde_json::to_string(&self.bootstrap()?)
            .map_err(|error| StorageError::Backend(format!("snapshot encoding failed: {error}")))
    }

    fn load_sidebar_expansion(&self) -> Result<Option<Vec<String>>, StorageError> {
        Ok(None)
    }

    fn save_sidebar_expansion(&self, _folder_ids: &[String]) -> Result<(), StorageError> {
        Ok(())
    }

    fn load_pane_layout(&self) -> Result<Option<String>, StorageError> {
        Ok(None)
    }

    fn save_pane_layout(&self, _layout_json: &str) -> Result<(), StorageError> {
        Ok(())
    }

    fn apply_operations(
        &self,
        operations: &[WorkspaceOperationEnvelope],
    ) -> Result<OperationAck, StorageError>;

    fn apply_operation_batches(
        &self,
        batches: &[Vec<WorkspaceOperationEnvelope>],
    ) -> Result<Vec<Result<OperationAck, StorageError>>, StorageError> {
        Ok(batches
            .iter()
            .map(|operations| self.apply_operations(operations))
            .collect())
    }

    fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, StorageError>;

    /// Searches within an optional set of note identities before ranking and limiting.
    fn search_filtered(
        &self,
        query: &str,
        limit: usize,
        note_ids: Option<&[String]>,
    ) -> Result<Vec<SearchHit>, StorageError> {
        match note_ids {
            None => self.search(query, limit),
            Some([]) => Ok(Vec::new()),
            Some(_) => Err(StorageError::Backend(
                "Filtered search is unavailable in this adapter".into(),
            )),
        }
    }

    /// The current documents and node records for the given identifiers, so a
    /// renderer can reconcile exactly the notes a sync cycle changed. Unknown
    /// identifiers are skipped.
    fn read_workspace_delta(&self, ids: &[String]) -> Result<WorkspaceDelta, StorageError>;

    /// The occurrences that touch the days `from` to `to` (exclusive) in a
    /// viewer's zone.
    fn read_calendar_range(
        &self,
        _from: &str,
        _to: &str,
        _zone: &str,
    ) -> Result<CalendarRange, StorageError> {
        Err(StorageError::InvalidOperation(
            "calendar reads are unavailable in this adapter".into(),
        ))
    }

    /// The same range, encoded as JSON for a renderer boundary.
    fn read_calendar_range_json(
        &self,
        from: &str,
        to: &str,
        zone: &str,
    ) -> Result<String, StorageError> {
        serde_json::to_string(&self.read_calendar_range(from, to, zone)?)
            .map_err(|error| StorageError::Backend(format!("range encoding failed: {error}")))
    }

    fn read_calendar_event(
        &self,
        _event_id: &str,
    ) -> Result<Option<CalendarEventDetail>, StorageError> {
        Err(StorageError::InvalidOperation(
            "calendar reads are unavailable in this adapter".into(),
        ))
    }

    /// The connected calendar accounts of this device.
    fn calendar_connections(&self) -> Result<Vec<CalendarConnection>, StorageError> {
        Ok(Vec::new())
    }

    fn save_calendar_connection(
        &self,
        _connection: &CalendarConnection,
    ) -> Result<(), StorageError> {
        Err(mirror_unavailable())
    }

    /// Removes an account with its calendars and events.
    fn delete_calendar_connection(&self, _id: &str) -> Result<(), StorageError> {
        Err(mirror_unavailable())
    }

    fn mirror_calendars(&self, _connection_id: &str) -> Result<Vec<MirrorCalendar>, StorageError> {
        Ok(Vec::new())
    }

    /// Stores the calendars an account lists and drops the ones it no
    /// longer lists, with their events. Sync tokens of kept calendars stay.
    fn replace_mirror_calendars(
        &self,
        _connection_id: &str,
        _calendars: &[MirrorCalendar],
        _now: i64,
    ) -> Result<(), StorageError> {
        Err(mirror_unavailable())
    }

    fn apply_mirror_page(&self, _page: &MirrorPage) -> Result<(), StorageError> {
        Err(mirror_unavailable())
    }

    fn mirror_event_ref(&self, _event_id: &str) -> Result<Option<MirrorEventRef>, StorageError> {
        Ok(None)
    }

    /// Every event row of one calendar, masters and overrides, for export.
    fn calendar_events(&self, _calendar_id: &str) -> Result<Vec<CalendarEvent>, StorageError> {
        Ok(Vec::new())
    }

    /// Attached images with no recognized text yet, newest first. Images a
    /// locked note holds are never listed.
    fn pending_image_text(&self) -> Result<Vec<PendingImageText>, StorageError> {
        Ok(Vec::new())
    }

    /// Stores the text recognized in one image so search can find its notes.
    /// Ignored when the image is gone or a locked note holds it by now.
    fn save_image_text(&self, _content_hash: &str, _text: &str) -> Result<(), StorageError> {
        Err(StorageError::InvalidOperation(
            "Image text search is unavailable in this adapter".into(),
        ))
    }

    /// Discards all recognized image text, which can be rebuilt from the blobs.
    fn clear_image_text(&self) -> Result<(), StorageError> {
        Ok(())
    }
}

/// An attached image that has no recognized text yet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingImageText {
    pub content_hash: String,
    pub mime_type: String,
}

fn mirror_unavailable() -> StorageError {
    StorageError::InvalidOperation("connected calendars are unavailable in this adapter".into())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportSummary {
    pub nodes: usize,
    pub documents: usize,
    pub history_items: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IntegrityReport {
    pub healthy: bool,
    pub issues: Vec<String>,
}

/// Maintenance of the rebuildable full-text projection.
///
/// The index is derived state: it is written inside the same serialized
/// transaction as the durable save it describes, and it can be discarded and
/// rebuilt from `documents` and `workspace_nodes` at any time. Rebuilding is
/// the recovery path for an index that drifted — because the text projection
/// changed shape, or because a partially written database lost rows — and it
/// never runs on a navigation or editing path.
pub trait SearchIndexMaintenance: Send + Sync {
    fn search_index_status(&self) -> Result<SearchIndexStatus, StorageError> {
        Err(StorageError::InvalidOperation(
            "Search index maintenance is unavailable in this adapter".into(),
        ))
    }

    /// Discards and reprojects the whole index in one transaction, returning
    /// the number of indexed notes. Running it twice leaves the same index.
    fn rebuild_search_index(&self) -> Result<SearchIndexStatus, StorageError> {
        Err(StorageError::InvalidOperation(
            "Search index maintenance is unavailable in this adapter".into(),
        ))
    }

    /// Readable notes the semantic projection has no rows for under `model`.
    fn notes_awaiting_embedding(
        &self,
        _model: &str,
        _limit: usize,
    ) -> Result<Vec<EmbeddingSource>, StorageError> {
        Err(semantic_unavailable())
    }

    /// Stores one note's embeddings. False when the note was locked, edited or
    /// removed since `source` was read, so nothing was written.
    fn store_note_embeddings(
        &self,
        _model: &str,
        _source: &EmbeddingSource,
        _chunks: &[EmbeddedChunk],
    ) -> Result<bool, StorageError> {
        Err(semantic_unavailable())
    }

    fn nearest_notes(
        &self,
        _model: &str,
        _query: &[f32],
        _limit: usize,
    ) -> Result<Vec<SearchHit>, StorageError> {
        Err(semantic_unavailable())
    }

    fn semantic_coverage(&self, _model: &str) -> Result<SemanticCoverage, StorageError> {
        Err(semantic_unavailable())
    }

    fn clear_note_embeddings(&self) -> Result<(), StorageError> {
        Err(semantic_unavailable())
    }
}

fn semantic_unavailable() -> StorageError {
    StorageError::InvalidOperation("Semantic search is unavailable in this adapter".into())
}

pub trait WorkspaceMaintenance: Send + Sync {
    fn export_archive(&self, exported_at: i64) -> Result<WorkspaceArchive, StorageError>;

    /// The archive a sync checkpoint publishes. Rows that exist on this
    /// device only stay out of it.
    fn export_checkpoint_archive(
        &self,
        exported_at: i64,
    ) -> Result<WorkspaceArchive, StorageError> {
        self.export_archive(exported_at)
    }

    fn replace_from_archive(
        &self,
        archive: &WorkspaceArchive,
    ) -> Result<ImportSummary, StorageError>;

    fn integrity_check(&self) -> Result<IntegrityReport, StorageError>;
}

/// Where a pending history revision came from. Local edits coalesce into one
/// revision per burst; a remote apply is its own revision; a superseded body
/// is a version the device never made canonical but must keep.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HistoryProvenance {
    Local,
    Remote,
    Superseded,
}

impl HistoryProvenance {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Local => "local",
            Self::Remote => "remote",
            Self::Superseded => "superseded",
        }
    }

    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "local" => Some(Self::Local),
            "remote" => Some(Self::Remote),
            "superseded" => Some(Self::Superseded),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingHistoryRevision {
    pub id: String,
    pub note_id: String,
    pub revision: i64,
    pub markdown: String,
    pub created_at: i64,
    pub attempts: i64,
    pub provenance: HistoryProvenance,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HistoryMaterialization {
    pub version_id: String,
    pub summary: String,
    pub additions: i64,
    pub deletions: i64,
    /// Absent for revisions committed before word counts were recorded.
    pub word_count: Option<i64>,
}

pub trait HistoryQueue: Send + Sync {
    fn claim_history_revision(
        &self,
        worker_id: &str,
        now_ms: i64,
        lease_ms: i64,
    ) -> Result<Option<PendingHistoryRevision>, StorageError>;

    fn complete_history_revision(
        &self,
        worker_id: &str,
        item_id: &str,
        materialization: &HistoryMaterialization,
    ) -> Result<(), StorageError>;

    fn release_history_revision(
        &self,
        worker_id: &str,
        item_id: &str,
        retry_at_ms: i64,
        diagnostic: &Diagnostic,
    ) -> Result<(), StorageError>;
}

pub trait HistoryCache: Send + Sync {
    fn replace_history_headers(&self, headers: &[HistoryHeader]) -> Result<usize, StorageError>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewSyncConnection {
    pub workspace_id: String,
    pub device_id: String,
    pub connected_at: i64,
    pub observed_server_sequence: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncConnection {
    pub workspace_id: String,
    pub device_id: String,
    pub connected_at: i64,
    pub observed_server_sequence: u64,
    pub next_client_sequence: u64,
    /// The checkpoint sequence this device was last rebuilt from; own-device
    /// operations above it with no outbox or received row are re-applied as
    /// remote operations.
    pub rehydrated_through: u64,
    /// The database came from a backup and has not caught up with the log
    /// yet. Nothing is pushed while this is set.
    pub restored: bool,
    /// The archive version of a checkpoint from a later release that this
    /// device holds in part. It publishes no checkpoint while this is set.
    pub archive_incomplete: Option<u16>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct PendingSyncBatch {
    pub workspace_id: String,
    pub request: SyncPushRequest,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockedSyncOperation {
    pub id: String,
    pub operation_type: String,
    pub reason_code: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq)]
pub enum RemoteSyncApplyOutcome {
    Applied(OperationAck),
    LocalEcho,
    /// The operation lost to state this device already holds; the cursor
    /// advanced and the received record carries the reason.
    Superseded {
        reason: SyncConflictReason,
    },
    Duplicate,
    NoOp,
    /// This build cannot read the operation. It is stored and replayed after
    /// an update; the cursor advanced past it.
    Deferred,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncTombstone {
    pub entity_kind: String,
    pub entity_id: String,
    pub scope_id: String,
    pub root_id: Option<String>,
    pub operation_id: Option<String>,
    pub server_sequence: Option<u64>,
    pub created_at: i64,
}

/// Device-local record of the workspace content key. The key material never
/// reaches the sync service: it is derived from the recovery code on each
/// device and cached here so the code is entered once per device. Local
/// canonical state stays plaintext, so a lost cache is re-derivable and never
/// loses data.
#[derive(Clone, PartialEq, Eq)]
pub struct WorkspaceSeal {
    /// The workspace the key was derived for. A record for any other
    /// workspace is never used, so a reset or relink cannot seal with a
    /// stale key.
    pub workspace_id: String,
    pub key_id: String,
    pub scheme: String,
    pub key_material: zeroize::Zeroizing<Vec<u8>>,
    pub enabled_at: i64,
    /// When the first sealed checkpoint was published, which is what lets the
    /// service compact the workspace's remaining plaintext operations away.
    pub sealed_checkpoint_at: Option<i64>,
    /// The server sequence encryption began after. Every pulled operation
    /// above it must be sealed, so a service that forges or downgrades an
    /// operation above the floor is refused rather than applied. It never
    /// moves once recorded.
    pub encrypted_from_server_sequence: u64,
}

impl std::fmt::Debug for WorkspaceSeal {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("WorkspaceSeal")
            .field("workspace_id", &self.workspace_id)
            .field("key_id", &self.key_id)
            .field("scheme", &self.scheme)
            .field("key_material", &"redacted")
            .field("enabled_at", &self.enabled_at)
            .field("sealed_checkpoint_at", &self.sealed_checkpoint_at)
            .field(
                "encrypted_from_server_sequence",
                &self.encrypted_from_server_sequence,
            )
            .finish()
    }
}

pub trait WorkspaceSyncQueue: Send + Sync {
    fn sync_connection(&self) -> Result<Option<SyncConnection>, StorageError>;

    /// The workspace content key this device holds, or `None` while the
    /// workspace replicates in the clear.
    fn workspace_seal(&self) -> Result<Option<WorkspaceSeal>, StorageError>;

    fn set_workspace_seal(&self, seal: &WorkspaceSeal) -> Result<(), StorageError>;

    /// Removes this device's key. Enabling uses it to roll back a key the
    /// service refused because another device encrypted the workspace first;
    /// it is not an off switch, and content already sealed stays sealed.
    fn clear_workspace_seal(&self) -> Result<(), StorageError>;

    fn connect_sync(&self, connection: &NewSyncConnection) -> Result<SyncConnection, StorageError>;

    fn disconnect_sync(&self, disconnected_at: i64) -> Result<(), StorageError>;

    fn claim_sync_operations(
        &self,
        worker_id: &str,
        now_ms: i64,
        lease_ms: i64,
        limit: usize,
    ) -> Result<Option<PendingSyncBatch>, StorageError>;

    fn acknowledge_sync_operations(
        &self,
        worker_id: &str,
        accepted: &[SyncAcceptedOperation],
    ) -> Result<(), StorageError>;

    fn release_sync_operations(
        &self,
        worker_id: &str,
        operation_ids: &[String],
        retry_at_ms: i64,
        diagnostic: &Diagnostic,
    ) -> Result<(), StorageError>;

    /// Releases claims this worker id holds from before `claimed_before_ms`
    /// without touching attempts or retry times. A relaunched process uses the
    /// same worker id, so its predecessor's claims would otherwise wait out
    /// the lease. Returns how many rows were released.
    fn release_sync_claims_before(
        &self,
        worker_id: &str,
        claimed_before_ms: i64,
    ) -> Result<usize, StorageError>;

    fn blocked_sync_operations(&self) -> Result<Vec<BlockedSyncOperation>, StorageError>;

    /// Moves operations out of the currently leased batch into the visible
    /// blocked record so one unpushable operation cannot wedge the queue.
    /// Every listed operation must be leased by `worker_id`; the remaining
    /// leased operations are released and the pending queue is renumbered to
    /// stay contiguous, all in one transaction.
    ///
    /// Renumbering is only safe while no row in the batch can be known to the
    /// server. When any leased row has been claimed more than once and the
    /// block is a local decision, the call fails with
    /// `StorageError::ReleaseRequired` and changes nothing; the caller must
    /// release the batch with retry so the server's idempotent accept settles
    /// it on the next push. A `cloud_rejected` block is exempt: the server
    /// rejects only batches it never accepted, so those rows cannot be
    /// server-visible.
    fn block_claimed_sync_operations(
        &self,
        worker_id: &str,
        operation_ids: &[String],
        reason_code: &str,
    ) -> Result<(), StorageError>;

    /// Reports whether any locally committed operation is still waiting to
    /// reach the server: a pending outbox row or an unresolved blocked row.
    /// Checkpoint hydration and publication refuse to run over such work.
    fn has_pending_sync_operations(&self) -> Result<bool, StorageError>;

    /// The earliest durable retry time among unclaimed outbox rows, or `None`
    /// when nothing is waiting on a retry delay.
    fn next_sync_attempt_at(&self) -> Result<Option<i64>, StorageError>;

    /// The earliest `claimed_at` among claimed outbox rows, or `None` when
    /// nothing is claimed. A claim becomes reclaimable one lease after it.
    fn earliest_sync_claim_at(&self) -> Result<Option<i64>, StorageError>;

    /// Clears the retry delay of every unclaimed outbox row scheduled after
    /// `now_ms`, so an explicit refresh pushes immediately. Returns how many
    /// rows were rescheduled.
    fn reset_sync_retry_times(&self, now_ms: i64) -> Result<usize, StorageError>;

    fn apply_remote_operations(
        &self,
        operations: &[ReplicatedWorkspaceOperation],
        received_at: i64,
    ) -> Result<Vec<RemoteSyncApplyOutcome>, StorageError>;

    /// Stores what the Worker's acknowledge answered: the lowest capability of
    /// the devices active in the last 30 days and the Worker's contract.
    /// `None` clears a value, so a rolled back Worker locks the gate again.
    /// Returns whether either changed.
    fn record_peer_capability(
        &self,
        lowest_peer: Option<u16>,
        worker_contract: Option<u16>,
        now_ms: i64,
    ) -> Result<bool, StorageError>;

    /// The user accepted that devices on an older release pause.
    fn accept_older_device_pause(&self, now_ms: i64) -> Result<(), StorageError>;

    fn sync_capability(&self) -> Result<skriuw_domain::SyncCapabilityView, StorageError>;

    /// How many received operations wait for a build that can read them.
    fn deferred_operation_count(&self) -> Result<u32, StorageError>;

    /// Applies the deferred operations this build can read, in server order,
    /// with the rules they would have met on arrival, in one transaction.
    /// Returns each one that changed or lost, for the change set.
    fn replay_deferred_operations(
        &self,
        received_at: i64,
    ) -> Result<Vec<(WorkspaceOperation, RemoteSyncApplyOutcome)>, StorageError>;

    /// Ends the pull-first phase of a restored database and continues the
    /// client sequence after the last one the server has seen. `server_last`
    /// is the server's own answer. Returns false, and changes nothing, while
    /// the log is too short to tell and no answer was given.
    fn finish_restore(&self, server_last: Option<u64>) -> Result<bool, StorageError>;

    /// Moves every unsent operation of a restored database to the blocked
    /// list and its body into history, because the log no longer reaches back
    /// to the backup and the database must be rebuilt from a checkpoint.
    fn park_restored_outbox(&self, now_ms: i64) -> Result<(), StorageError>;

    fn sync_tombstones(&self) -> Result<Vec<SyncTombstone>, StorageError>;

    /// Initialize a freshly connected device from a verified checkpoint so it
    /// only replays the ordered tail after `checkpoint_server_sequence`. The
    /// precondition (cursor 0, no client sequence consumed, no received rows,
    /// empty outbox, no unresolved blocked rows) is checked inside the same
    /// transaction that replaces canonical state.
    fn hydrate_from_checkpoint(
        &self,
        archive: &WorkspaceArchive,
        checkpoint_server_sequence: u64,
    ) -> Result<ImportSummary, StorageError>;

    /// Rebuild an already-connected device from a verified checkpoint after the
    /// server truncated the log below its cursor. Requires an empty outbox;
    /// blocked rows, tombstones, and pending history for notes in the archive
    /// survive, every received row and document head is dropped so own
    /// operations above the checkpoint re-apply, and the cursor moves to
    /// `checkpoint_server_sequence`.
    fn rehydrate_from_checkpoint(
        &self,
        archive: &WorkspaceArchive,
        checkpoint_server_sequence: u64,
    ) -> Result<ImportSummary, StorageError>;

    /// Re-enqueue every unresolved blocked operation whose declared asset
    /// content `asset_available` now reports present, so a block clears on
    /// its own once the missing bytes replicate. Returns how many operations
    /// went back into the pending queue.
    fn requeue_blocked_sync_operations_with_assets(
        &self,
        now_ms: i64,
        asset_available: &dyn Fn(&str, &str) -> bool,
    ) -> Result<usize, StorageError>;
}

/// User-facing recovery over the blocked sync queue: inspect what could not
/// be pushed and resolve each record explicitly. Every resolution stays a
/// durable, visible row; nothing is ever dropped silently.
pub trait SyncRecovery: Send + Sync {
    fn sync_recovery_view(&self) -> Result<skriuw_domain::SyncRecoveryView, StorageError>;

    /// Move one blocked operation back into the pending queue so the next
    /// cycle pushes it again. Fails with an actionable error when the
    /// operation can never upload under the current sync protocol.
    fn retry_blocked_sync_operation(
        &self,
        blocked_id: &str,
        now_ms: i64,
    ) -> Result<(), StorageError>;

    /// Resolve one blocked operation as discarded. The record is kept and
    /// remains listed so the decision stays auditable.
    fn discard_blocked_sync_operation(
        &self,
        blocked_id: &str,
        now_ms: i64,
    ) -> Result<(), StorageError>;
}

/// Local-only, diagnostics-class accounting of AI runs. Nothing here takes
/// part in sync, archives, exports, or backup verification: the rows exist to
/// let one device answer what it spent and where, and to be erased on demand.
pub trait AiRunHistory: Send + Sync {
    fn ai_history_settings(&self) -> Result<skriuw_domain::AiHistorySettings, StorageError>;

    fn set_ai_history_settings(
        &self,
        settings: skriuw_domain::AiHistorySettings,
    ) -> Result<skriuw_domain::AiHistorySettings, StorageError>;

    /// Append one terminalized run and apply retention in the same
    /// transaction. Prompt text is dropped here when retention is off, so no
    /// caller can write it past the toggle.
    fn record_ai_run(
        &self,
        record: &skriuw_domain::AiRunRecord,
        now_ms: i64,
    ) -> Result<(), StorageError>;

    fn prune_ai_runs(&self, now_ms: i64) -> Result<u32, StorageError>;

    fn list_ai_runs(
        &self,
        filter: &skriuw_domain::AiRunFilter,
    ) -> Result<Vec<skriuw_domain::AiRunRecord>, StorageError>;

    /// Aggregates are derived by query at read time; no total is stored.
    fn aggregate_ai_usage(
        &self,
        since_ms: i64,
    ) -> Result<Vec<skriuw_domain::AiUsageAggregate>, StorageError>;

    /// Purge every run. Returns the number of rows removed.
    fn clear_ai_runs(&self) -> Result<u32, StorageError>;
}

impl<T> WorkspaceStorage for Arc<T>
where
    T: WorkspaceStorage + ?Sized,
{
    fn pending_image_text(&self) -> Result<Vec<PendingImageText>, StorageError> {
        self.as_ref().pending_image_text()
    }

    fn save_image_text(&self, content_hash: &str, text: &str) -> Result<(), StorageError> {
        self.as_ref().save_image_text(content_hash, text)
    }

    fn clear_image_text(&self) -> Result<(), StorageError> {
        self.as_ref().clear_image_text()
    }

    fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError> {
        self.as_ref().bootstrap()
    }

    fn referenced_image_hashes(&self) -> Result<BTreeSet<String>, StorageError> {
        self.as_ref().referenced_image_hashes()
    }

    fn bootstrap_json(&self) -> Result<String, StorageError> {
        self.as_ref().bootstrap_json()
    }

    fn load_sidebar_expansion(&self) -> Result<Option<Vec<String>>, StorageError> {
        self.as_ref().load_sidebar_expansion()
    }

    fn save_sidebar_expansion(&self, folder_ids: &[String]) -> Result<(), StorageError> {
        self.as_ref().save_sidebar_expansion(folder_ids)
    }

    fn load_pane_layout(&self) -> Result<Option<String>, StorageError> {
        self.as_ref().load_pane_layout()
    }

    fn save_pane_layout(&self, layout_json: &str) -> Result<(), StorageError> {
        self.as_ref().save_pane_layout(layout_json)
    }

    fn apply_operations(
        &self,
        operations: &[WorkspaceOperationEnvelope],
    ) -> Result<OperationAck, StorageError> {
        self.as_ref().apply_operations(operations)
    }

    fn apply_operation_batches(
        &self,
        batches: &[Vec<WorkspaceOperationEnvelope>],
    ) -> Result<Vec<Result<OperationAck, StorageError>>, StorageError> {
        self.as_ref().apply_operation_batches(batches)
    }

    fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, StorageError> {
        self.as_ref().search(query, limit)
    }

    fn search_filtered(
        &self,
        query: &str,
        limit: usize,
        note_ids: Option<&[String]>,
    ) -> Result<Vec<SearchHit>, StorageError> {
        self.as_ref().search_filtered(query, limit, note_ids)
    }

    fn read_workspace_delta(&self, ids: &[String]) -> Result<WorkspaceDelta, StorageError> {
        self.as_ref().read_workspace_delta(ids)
    }
}

impl<T> SearchIndexMaintenance for Arc<T>
where
    T: SearchIndexMaintenance + ?Sized,
{
    fn search_index_status(&self) -> Result<SearchIndexStatus, StorageError> {
        self.as_ref().search_index_status()
    }

    fn rebuild_search_index(&self) -> Result<SearchIndexStatus, StorageError> {
        self.as_ref().rebuild_search_index()
    }

    fn notes_awaiting_embedding(
        &self,
        model: &str,
        limit: usize,
    ) -> Result<Vec<EmbeddingSource>, StorageError> {
        self.as_ref().notes_awaiting_embedding(model, limit)
    }

    fn store_note_embeddings(
        &self,
        model: &str,
        source: &EmbeddingSource,
        chunks: &[EmbeddedChunk],
    ) -> Result<bool, StorageError> {
        self.as_ref().store_note_embeddings(model, source, chunks)
    }

    fn nearest_notes(
        &self,
        model: &str,
        query: &[f32],
        limit: usize,
    ) -> Result<Vec<SearchHit>, StorageError> {
        self.as_ref().nearest_notes(model, query, limit)
    }

    fn semantic_coverage(&self, model: &str) -> Result<SemanticCoverage, StorageError> {
        self.as_ref().semantic_coverage(model)
    }

    fn clear_note_embeddings(&self) -> Result<(), StorageError> {
        self.as_ref().clear_note_embeddings()
    }
}

impl<T> WorkspaceMaintenance for Arc<T>
where
    T: WorkspaceMaintenance + ?Sized,
{
    fn export_archive(&self, exported_at: i64) -> Result<WorkspaceArchive, StorageError> {
        self.as_ref().export_archive(exported_at)
    }

    fn export_checkpoint_archive(
        &self,
        exported_at: i64,
    ) -> Result<WorkspaceArchive, StorageError> {
        self.as_ref().export_checkpoint_archive(exported_at)
    }

    fn replace_from_archive(
        &self,
        archive: &WorkspaceArchive,
    ) -> Result<ImportSummary, StorageError> {
        self.as_ref().replace_from_archive(archive)
    }

    fn integrity_check(&self) -> Result<IntegrityReport, StorageError> {
        self.as_ref().integrity_check()
    }
}

impl<T> HistoryQueue for Arc<T>
where
    T: HistoryQueue + ?Sized,
{
    fn claim_history_revision(
        &self,
        worker_id: &str,
        now_ms: i64,
        lease_ms: i64,
    ) -> Result<Option<PendingHistoryRevision>, StorageError> {
        self.as_ref()
            .claim_history_revision(worker_id, now_ms, lease_ms)
    }

    fn complete_history_revision(
        &self,
        worker_id: &str,
        item_id: &str,
        materialization: &HistoryMaterialization,
    ) -> Result<(), StorageError> {
        self.as_ref()
            .complete_history_revision(worker_id, item_id, materialization)
    }

    fn release_history_revision(
        &self,
        worker_id: &str,
        item_id: &str,
        retry_at_ms: i64,
        diagnostic: &Diagnostic,
    ) -> Result<(), StorageError> {
        self.as_ref()
            .release_history_revision(worker_id, item_id, retry_at_ms, diagnostic)
    }
}

impl<T> WorkspaceSyncQueue for Arc<T>
where
    T: WorkspaceSyncQueue + ?Sized,
{
    fn sync_connection(&self) -> Result<Option<SyncConnection>, StorageError> {
        self.as_ref().sync_connection()
    }

    fn workspace_seal(&self) -> Result<Option<WorkspaceSeal>, StorageError> {
        self.as_ref().workspace_seal()
    }

    fn set_workspace_seal(&self, seal: &WorkspaceSeal) -> Result<(), StorageError> {
        self.as_ref().set_workspace_seal(seal)
    }

    fn clear_workspace_seal(&self) -> Result<(), StorageError> {
        self.as_ref().clear_workspace_seal()
    }

    fn connect_sync(&self, connection: &NewSyncConnection) -> Result<SyncConnection, StorageError> {
        self.as_ref().connect_sync(connection)
    }

    fn disconnect_sync(&self, disconnected_at: i64) -> Result<(), StorageError> {
        self.as_ref().disconnect_sync(disconnected_at)
    }

    fn claim_sync_operations(
        &self,
        worker_id: &str,
        now_ms: i64,
        lease_ms: i64,
        limit: usize,
    ) -> Result<Option<PendingSyncBatch>, StorageError> {
        self.as_ref()
            .claim_sync_operations(worker_id, now_ms, lease_ms, limit)
    }

    fn acknowledge_sync_operations(
        &self,
        worker_id: &str,
        accepted: &[SyncAcceptedOperation],
    ) -> Result<(), StorageError> {
        self.as_ref()
            .acknowledge_sync_operations(worker_id, accepted)
    }

    fn release_sync_operations(
        &self,
        worker_id: &str,
        operation_ids: &[String],
        retry_at_ms: i64,
        diagnostic: &Diagnostic,
    ) -> Result<(), StorageError> {
        self.as_ref()
            .release_sync_operations(worker_id, operation_ids, retry_at_ms, diagnostic)
    }

    fn release_sync_claims_before(
        &self,
        worker_id: &str,
        claimed_before_ms: i64,
    ) -> Result<usize, StorageError> {
        self.as_ref()
            .release_sync_claims_before(worker_id, claimed_before_ms)
    }

    fn blocked_sync_operations(&self) -> Result<Vec<BlockedSyncOperation>, StorageError> {
        self.as_ref().blocked_sync_operations()
    }

    fn block_claimed_sync_operations(
        &self,
        worker_id: &str,
        operation_ids: &[String],
        reason_code: &str,
    ) -> Result<(), StorageError> {
        self.as_ref()
            .block_claimed_sync_operations(worker_id, operation_ids, reason_code)
    }

    fn has_pending_sync_operations(&self) -> Result<bool, StorageError> {
        self.as_ref().has_pending_sync_operations()
    }

    fn next_sync_attempt_at(&self) -> Result<Option<i64>, StorageError> {
        self.as_ref().next_sync_attempt_at()
    }

    fn earliest_sync_claim_at(&self) -> Result<Option<i64>, StorageError> {
        self.as_ref().earliest_sync_claim_at()
    }

    fn reset_sync_retry_times(&self, now_ms: i64) -> Result<usize, StorageError> {
        self.as_ref().reset_sync_retry_times(now_ms)
    }

    fn apply_remote_operations(
        &self,
        operations: &[ReplicatedWorkspaceOperation],
        received_at: i64,
    ) -> Result<Vec<RemoteSyncApplyOutcome>, StorageError> {
        self.as_ref()
            .apply_remote_operations(operations, received_at)
    }

    fn record_peer_capability(
        &self,
        lowest_peer: Option<u16>,
        worker_contract: Option<u16>,
        now_ms: i64,
    ) -> Result<bool, StorageError> {
        self.as_ref()
            .record_peer_capability(lowest_peer, worker_contract, now_ms)
    }

    fn accept_older_device_pause(&self, now_ms: i64) -> Result<(), StorageError> {
        self.as_ref().accept_older_device_pause(now_ms)
    }

    fn sync_capability(&self) -> Result<skriuw_domain::SyncCapabilityView, StorageError> {
        self.as_ref().sync_capability()
    }

    fn deferred_operation_count(&self) -> Result<u32, StorageError> {
        self.as_ref().deferred_operation_count()
    }

    fn replay_deferred_operations(
        &self,
        received_at: i64,
    ) -> Result<Vec<(WorkspaceOperation, RemoteSyncApplyOutcome)>, StorageError> {
        self.as_ref().replay_deferred_operations(received_at)
    }

    fn finish_restore(&self, server_last: Option<u64>) -> Result<bool, StorageError> {
        self.as_ref().finish_restore(server_last)
    }

    fn park_restored_outbox(&self, now_ms: i64) -> Result<(), StorageError> {
        self.as_ref().park_restored_outbox(now_ms)
    }

    fn sync_tombstones(&self) -> Result<Vec<SyncTombstone>, StorageError> {
        self.as_ref().sync_tombstones()
    }

    fn hydrate_from_checkpoint(
        &self,
        archive: &WorkspaceArchive,
        checkpoint_server_sequence: u64,
    ) -> Result<ImportSummary, StorageError> {
        self.as_ref()
            .hydrate_from_checkpoint(archive, checkpoint_server_sequence)
    }

    fn rehydrate_from_checkpoint(
        &self,
        archive: &WorkspaceArchive,
        checkpoint_server_sequence: u64,
    ) -> Result<ImportSummary, StorageError> {
        self.as_ref()
            .rehydrate_from_checkpoint(archive, checkpoint_server_sequence)
    }

    fn requeue_blocked_sync_operations_with_assets(
        &self,
        now_ms: i64,
        asset_available: &dyn Fn(&str, &str) -> bool,
    ) -> Result<usize, StorageError> {
        self.as_ref()
            .requeue_blocked_sync_operations_with_assets(now_ms, asset_available)
    }
}

impl<T> SyncRecovery for Arc<T>
where
    T: SyncRecovery + ?Sized,
{
    fn sync_recovery_view(&self) -> Result<skriuw_domain::SyncRecoveryView, StorageError> {
        self.as_ref().sync_recovery_view()
    }

    fn retry_blocked_sync_operation(
        &self,
        blocked_id: &str,
        now_ms: i64,
    ) -> Result<(), StorageError> {
        self.as_ref()
            .retry_blocked_sync_operation(blocked_id, now_ms)
    }

    fn discard_blocked_sync_operation(
        &self,
        blocked_id: &str,
        now_ms: i64,
    ) -> Result<(), StorageError> {
        self.as_ref()
            .discard_blocked_sync_operation(blocked_id, now_ms)
    }
}

impl<T> HistoryCache for Arc<T>
where
    T: HistoryCache + ?Sized,
{
    fn replace_history_headers(&self, headers: &[HistoryHeader]) -> Result<usize, StorageError> {
        self.as_ref().replace_history_headers(headers)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn workspace_seal_debug_output_never_shows_key_material() {
        let seal = super::WorkspaceSeal {
            workspace_id: "workspace-1".into(),
            key_id: "0f1e2d3c4b5a6978".into(),
            scheme: "argon2id-xchacha20poly1305-v2".into(),
            key_material: vec![0xab; 32].into(),
            enabled_at: 1,
            sealed_checkpoint_at: None,
            encrypted_from_server_sequence: 0,
        };
        let rendered = format!("{seal:?}");
        assert!(rendered.contains("redacted"));
        assert!(!rendered.contains("171"));
        assert!(rendered.contains("0f1e2d3c4b5a6978"));
    }

    use super::{
        Diagnostic, DiagnosticCategory, DiagnosticContext, MAX_DIAGNOSTIC_MESSAGE_BYTES,
        StorageError,
    };

    #[test]
    fn bounds_utf8_diagnostic_messages_and_normalizes_controls() {
        let message = format!("\n\t{}\r\n", "é".repeat(600));
        let diagnostic = Diagnostic::new(
            DiagnosticContext::History,
            DiagnosticCategory::Backend,
            message,
        );

        assert_eq!(diagnostic.message().len(), MAX_DIAGNOSTIC_MESSAGE_BYTES);
        assert_eq!(diagnostic.message().chars().count(), 512);
        assert!(!diagnostic.message().contains(char::is_control));
        assert_eq!(
            diagnostic.to_string(),
            format!("history.backend: {}", diagnostic.message())
        );
    }

    #[test]
    fn replaces_empty_diagnostic_messages() {
        let diagnostic = Diagnostic::new(
            DiagnosticContext::Runtime,
            DiagnosticCategory::Internal,
            "\n\t",
        );

        assert_eq!(diagnostic.message(), "operation failed");
    }

    #[test]
    fn maps_storage_errors_without_exposing_backend_details() {
        let backend = StorageError::Backend("/private/workspace.sqlite: disk failure".into())
            .diagnostic(DiagnosticContext::Backup);
        let conflict = StorageError::RevisionConflict {
            id: "secret-note-id".into(),
            expected: 4,
            current: 5,
        }
        .diagnostic(DiagnosticContext::Storage);

        assert_eq!(backend.context, DiagnosticContext::Backup);
        assert_eq!(backend.category, DiagnosticCategory::Backend);
        assert_eq!(backend.message(), "storage backend failed");
        assert_eq!(conflict.category, DiagnosticCategory::Conflict);
        assert_eq!(
            conflict.message(),
            "revision conflict: expected 4, current 5"
        );
        assert!(!conflict.to_string().contains("secret-note-id"));
    }

    #[test]
    fn assigns_stable_storage_categories() {
        let cases = [
            (
                StorageError::UnsupportedProtocol(2),
                DiagnosticCategory::InvalidInput,
            ),
            (
                StorageError::NotFound("note-1".into()),
                DiagnosticCategory::NotFound,
            ),
            (
                StorageError::RevisionConflict {
                    id: "note-1".into(),
                    expected: 1,
                    current: 2,
                },
                DiagnosticCategory::Conflict,
            ),
            (
                StorageError::InvalidOperation("invalid".into()),
                DiagnosticCategory::InvalidInput,
            ),
            (
                StorageError::AlreadyExists("target".into()),
                DiagnosticCategory::AlreadyExists,
            ),
            (
                StorageError::Backend("detail".into()),
                DiagnosticCategory::Backend,
            ),
            (
                StorageError::Busy("database is locked".into()),
                DiagnosticCategory::Unavailable,
            ),
            (
                StorageError::ReleaseRequired("attempts".into()),
                DiagnosticCategory::Conflict,
            ),
        ];

        for (error, expected) in cases {
            assert_eq!(
                error.diagnostic(DiagnosticContext::Storage).category,
                expected
            );
        }
    }
}

/// A request to install the workspace's note lock. `entropy` supplies the
/// content key, the recovery code, and the KDF salt from the caller's
/// platform randomness, in that order, so the shared crates never link a
/// random-number source.
#[derive(Clone)]
pub struct ConfigureNoteLockRequest {
    pub kind: NoteLockKind,
    pub secret: String,
    pub hint: Option<String>,
    pub entropy: Vec<u8>,
}

impl fmt::Debug for ConfigureNoteLockRequest {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("ConfigureNoteLockRequest")
            .field("kind", &self.kind)
            .field("hint", &self.hint)
            .field("secret", &"<redacted>")
            .field("entropy", &"<redacted>")
            .finish()
    }
}

/// A request to set a new secret from the recovery code, or to change the
/// secret while the current one is known.
#[derive(Clone)]
pub struct ReplaceNoteLockSecretRequest {
    pub kind: NoteLockKind,
    pub secret: String,
    pub hint: Option<String>,
}

impl fmt::Debug for ReplaceNoteLockSecretRequest {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_struct("ReplaceNoteLockSecretRequest")
            .field("kind", &self.kind)
            .field("hint", &self.hint)
            .field("secret", &"<redacted>")
            .finish()
    }
}

/// Note locking: a workspace-wide secret whose derived key seals the bodies of
/// locked notes at rest. The adapter holds the opened key for the session only;
/// nothing here ever returns key material.
pub trait NoteLockAccess: Send + Sync {
    fn note_lock_state(&self, _now_ms: i64) -> Result<NoteLockState, StorageError> {
        Ok(NoteLockState::unconfigured())
    }

    /// Installs the lock and returns the recovery code exactly once. The
    /// session is unlocked afterwards.
    fn configure_note_lock(
        &self,
        _request: ConfigureNoteLockRequest,
        _now_ms: i64,
    ) -> Result<String, StorageError> {
        Err(note_lock_unavailable())
    }

    /// Opens the session with the secret. A wrong secret counts as a failed
    /// attempt and, after the free attempts, starts a growing delay.
    fn unlock_note_lock(&self, _secret: &str, _now_ms: i64) -> Result<NoteLockState, StorageError> {
        Err(note_lock_unavailable())
    }

    /// Opens the session with the recovery code and installs a new secret.
    fn recover_note_lock(
        &self,
        _recovery_code: &str,
        _request: ReplaceNoteLockSecretRequest,
        _now_ms: i64,
    ) -> Result<NoteLockState, StorageError> {
        Err(note_lock_unavailable())
    }

    /// Replaces the secret. The session must be unlocked.
    fn change_note_lock_secret(
        &self,
        _request: ReplaceNoteLockSecretRequest,
        _now_ms: i64,
    ) -> Result<NoteLockState, StorageError> {
        Err(note_lock_unavailable())
    }

    /// Drops the session key. Locked notes read as placeholders again.
    fn relock_note_lock(&self) -> Result<NoteLockState, StorageError> {
        Err(note_lock_unavailable())
    }

    /// The opened bodies of locked notes, all of them or only `note_ids`.
    /// Requires an unlocked session.
    fn read_locked_documents(
        &self,
        _note_ids: Option<&[String]>,
    ) -> Result<Vec<WorkspaceDocument>, StorageError> {
        Err(note_lock_unavailable())
    }

    /// Unlocks every locked note permanently and removes the lock. Requires an
    /// unlocked session.
    fn remove_note_lock(&self, _now_ms: i64) -> Result<OperationAck, StorageError> {
        Err(note_lock_unavailable())
    }
}

fn note_lock_unavailable() -> StorageError {
    StorageError::InvalidOperation("note locking is unavailable in this storage adapter".into())
}
