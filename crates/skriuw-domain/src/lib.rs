use std::{
    collections::{BTreeMap, BTreeSet},
    io,
};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

mod ai;
mod ai_history;
mod annotation;
mod archive;
mod calendar;
mod calendar_mirror;
mod capability;
mod checkpoint;
mod chunk;
mod database_view;
mod local_ai;
mod lock;
mod operation;
mod prompt;
mod properties;
mod reconcile;
mod references;
mod remote_ai;
mod search;
mod semantic;
mod settings;
mod snapshot;
mod sync;
mod sync_policy;
mod task;
mod transcribe;

pub use ai::{
    AiCancellation, AiComplete, AiCompletionDelta, AiCompletionEvent, AiCompletionParameters,
    AiCompletionRequest, AiCompletionTerminal, AiEventSink, AiProviderError,
    AiProviderErrorCategory, AiRecoveryAction, AiSinkError, AiUsage, AiValidationError,
    MAX_AI_DELTA_BYTES, MAX_AI_DURATION_MS, MAX_AI_ERROR_MESSAGE_BYTES, MAX_AI_IDENTIFIER_BYTES,
    MAX_AI_PROMPT_BYTES, MAX_AI_RESPONSE_BYTES, MAX_AI_RETRIES, MAX_AI_TOKEN_COUNT,
};
pub use ai_history::{
    AI_RUN_ORIGIN_PLAYGROUND, AI_TOKEN_ESTIMATE_BYTES, AiHistoryRetention, AiHistorySettings,
    AiHistoryView, AiModelPrice, AiModelPricing, AiRunFilter, AiRunPrompts, AiRunRecord,
    AiRunRecorder, AiRunState, AiRunStatus, AiRunSummary, AiRunTokens, AiTokenSource,
    AiUsageAggregate, DEFAULT_AI_HISTORY_MAX_AGE_DAYS, DEFAULT_AI_HISTORY_MAX_RUNS,
    DEFAULT_AI_RUN_PAGE, MAX_AI_HISTORY_MAX_AGE_DAYS, MAX_AI_HISTORY_MAX_RUNS, MAX_AI_RUN_PAGE,
    ai_run_cost_micros, ai_run_record, ai_token_source_as_str, estimate_ai_tokens,
    parse_ai_token_source,
};
pub use archive::*;
pub use capability::{
    GATE_EXEMPT_OPERATIONS, GateFacts, LOCAL_CALENDAR_CAPABILITY, NewOperationGate,
    SYNC_CAPABILITY_VIEW_VERSION, SyncCapabilityView, new_operation_gate, operation_capability,
};
pub use checkpoint::{
    CHECKPOINT_CONTENT_MIME_TYPE, CheckpointSeal, CheckpointValidationError,
    WORKSPACE_CHECKPOINT_VERSION, WorkspaceCheckpoint,
};
pub use chunk::{
    CANONICAL_CHUNK_BYTES, CONTENT_DIGEST_HEX_BYTES, CONTENT_MANIFEST_VERSION, ContentChunkRef,
    ContentEncoding, ContentHashAlgorithm, ContentManifest, ContentManifestKind,
    ContentValidationError, MAX_CONTENT_BYTES, MAX_CONTENT_MIME_BYTES, MAX_MANIFEST_CHUNKS,
    content_digest, validate_content_digest,
};
pub use database_view::{
    DATABASE_VIEWS_BUDGET_BYTES, DATABASE_VIEWS_EXTENSION, DATABASE_VIEWS_VERSION,
    MAX_DATABASE_SCOPES, MAX_DATABASE_VIEW_BYTES, REPLICATED_SETTING_EXTENSIONS,
    WORKSPACE_DATABASE_SCOPE, database_scope_key, database_view_operations, merge_database_view,
    stored_database_view, validate_database_view,
};
pub use local_ai::{
    LocalAiError, LocalAiErrorCategory, LocalAiModel, LocalAiOperation, LocalAiProgress,
    LocalAiProgressSink, LocalAiRuntime, LocalAiRuntimeState, LocalAiStatus,
    MAX_LOCAL_AI_MODEL_NAME_BYTES, MAX_LOCAL_AI_STATUS_BYTES,
};
pub use lock::{
    LockedDocumentBody, MAX_NOTE_LOCK_HINT_CHARS, MAX_NOTE_LOCK_SECRET_BYTES,
    MIN_NOTE_LOCK_PASSPHRASE_CHARS, MIN_NOTE_LOCK_PIN_DIGITS, NOTE_LOCK_CONFIGURE_ENTROPY_BYTES,
    NOTE_LOCK_FREE_ATTEMPTS, NOTE_LOCK_KEY_BYTES, NOTE_LOCK_RECOVERY_ENTROPY_BYTES,
    NOTE_LOCK_SALT_BYTES, NOTE_LOCK_SCHEME, NoteLockConfig, NoteLockKind, NoteLockState,
    SealedPayload, locked_document_placeholder, unlock_retry_delay_ms, validate_note_lock_config,
    validate_note_lock_hint, validate_note_lock_secret, validate_sealed_payload,
};
pub use prompt::{
    BUILT_IN_PROMPT_LIBRARY_VERSION, BUILT_IN_PROMPTS, BuiltInPrompt, BuiltInPromptLibrary,
    MAX_PROMPT_NAME_BYTES, MAX_PROMPT_SYSTEM_BYTES, MAX_PROMPT_TEMPERATURE_MILLIS,
    PromptInputShape, PromptParameters, WorkspacePrompt, built_in_prompt,
    validate_workspace_prompts,
};
pub use properties::*;
pub use reconcile::{
    RemoteOperationDecision, RemoteTargetState, SyncConflictReason, classify_apply_failure,
    reconcile_remote_operation,
};
pub use references::*;
pub use remote_ai::{
    AiCredentialError, CredentialVaultDetection, CredentialVaultState,
    MAX_REMOTE_AI_CATALOG_MODELS, MAX_REMOTE_AI_CONTEXT_TOKENS, MAX_REMOTE_AI_LABEL_BYTES,
    MAX_REMOTE_AI_LISTED_MODELS, MAX_REMOTE_AI_PRICE_MICROS, REMOTE_AI_DISCLOSURE_VERSION,
    RemoteAiCatalog, RemoteAiCatalogError, RemoteAiConsent, RemoteAiKeyTier, RemoteAiModel,
    RemoteAiModelDirectory, RemoteAiModelListing, RemoteAiModelRef, RemoteAiModelSource,
    RemoteAiProviderState,
};
pub use search::{SEARCH_INDEX_VERSION, SearchIndexStatus, index_text};
pub use semantic::{
    EmbeddedChunk, EmbeddingSource, MAX_CHUNKS_PER_NOTE, MAX_EMBEDDING_DIMENSIONS,
    SemanticCoverage, TextChunk, embedding_chunks, normalize_embedding, similarity,
};
pub use settings::*;
pub use snapshot::*;
pub use sync::{
    BlockedSyncOperationView, CLIENT_SYNC_CAPABILITY, ClientSyncOperation, DecodedEnvelope,
    DiscardedSyncOperationView, EnvelopeDecodeError, MAX_INLINE_SYNC_OPERATION_BYTES,
    MAX_OPERATION_ASSET_MANIFESTS, MAX_SAFE_SYNC_SEQUENCE, MAX_SEAL_SCHEME_BYTES,
    MAX_SYNC_BATCH_BYTES, MAX_SYNC_BATCH_OPERATIONS, MAX_SYNC_PULL_OPERATIONS,
    MIN_CHUNKED_CONTENT_PROTOCOL_VERSION, MIN_SEALED_CONTENT_PROTOCOL_VERSION,
    ReplicatedWorkspaceOperation, RequiredAssetContent, SEAL_KEY_ID_HEX_CHARACTERS,
    SEAL_NONCE_BASE64_CHARACTERS, SEALED_CONTENT_MIME_TYPE, SUPPORTED_SYNC_PROTOCOL_VERSIONS,
    SYNC_RECOVERY_VIEW_VERSION, SealedContent, SealedTransport, SyncAcceptedOperation,
    SyncOperationPayload, SyncPullResponse, SyncPushRequest, SyncPushResponse, SyncRecoveryView,
    SyncReplicationClass, SyncValidationError, UnreadableCause, UnreadableOperation,
    WORKSPACE_OPERATION_SYNC_POLICY_V1, WORKSPACE_SYNC_PROTOCOL_VERSION, WorkspaceEncryptionMarker,
    WorkspaceOperationSyncPolicy, decode_envelope_value, decode_replicated_envelope,
    validate_sync_identifier, validate_sync_sequence,
};
pub use sync_policy::{
    BlockedSyncReason, CanonicalDocument, InitialSyncError, OutboxAdmission, OutboxTail,
    ParkedSyncOperation, RemoteApplyErrorKind, RemoteApplyFailure, SupersededDocumentPlan,
    SupersededNoteState, SyncWriteTarget, blocked_reason_is_retryable, blocking_requires_release,
    carried_document, coalesces_into_tail, created_field, document_write_target,
    documents_equivalent, initial_sync_operations, outbox_admission, primary_write_target,
    remote_apply_failure, requeued_operation, secondary_write, superseded_document_plan,
    sync_write_targets, task_record_half,
};
pub use task::{
    DocumentTaskLink, MAX_TASK_ASSIGNEES, MAX_TASK_DESCRIPTION_BYTES, MAX_TASK_TAGS, TaskPriority,
    TaskReminder, TaskSource, TaskSourceDocument, TaskStatus, WorkspaceTask, document_task_links,
    unique_document_task_link, validate_workspace_tasks,
};

pub use transcribe::{
    AI_AUDIO_MIME_TYPES, AiTranscribe, AiTranscriptionModel, AiTranscriptionRequest,
    AiTranscriptionResult, AiTranscriptionTerminal, MAX_AI_AUDIO_BYTES, MAX_AI_LANGUAGE_BYTES,
    MAX_AI_TRANSCRIPT_BYTES,
};

pub use annotation::{
    AnnotationComment, AnnotationStatus, MAX_ANNOTATION_ANCHOR_TEXT_BYTES,
    MAX_ANNOTATION_COMMENT_BYTES, MAX_ANNOTATION_COMMENTS, WorkspaceAnnotation,
};
pub use calendar::{
    CALENDAR_COLORS, CALENDAR_TOMBSTONE_KINDS, CalendarArchive, CalendarChange, CalendarEvent,
    CalendarEventChange, CalendarEventDetail, CalendarEventDetails, CalendarEventLink,
    CalendarEventStatus, CalendarEventTime, CalendarMention, CalendarProblem, CalendarRange,
    CalendarRecord, CalendarReference, CalendarTombstone, CreateCalendar, CreateCalendarEvent,
    DeleteCalendar, DeleteCalendarEvent, EventOccurrence, EventStatus, ImportCalendarEvents,
    MAX_IMPORTED_EVENTS, MAX_SPLIT_MOVED, SplitCalendarSeries, SplitFrom, Transparency,
    UpdateCalendar, UpdateCalendarEvent, WorkspaceCalendar, calendar_mentions, rule_has_utc_until,
};
pub use calendar_mirror::{
    CalendarConnection, MirrorCalendar, MirrorEvent, MirrorEventRef, MirrorPage,
};
pub use operation::{
    NodePlacement, NodePosition, WorkspaceOperation, WorkspaceOperationEnvelope,
    validate_operation_group,
};

pub const WORKSPACE_PROTOCOL_VERSION: u16 = 1;
pub const WORKSPACE_ARCHIVE_VERSION: u16 = 7;
/// The version an archive without calendar data is written as, so a device
/// on the release before calendars reads it whole.
pub const ARCHIVE_VERSION_WITHOUT_CALENDARS: u16 = 6;
pub const SUPPORTED_ARCHIVE_VERSIONS: [u16; 7] = [1, 2, 3, 4, 5, 6, 7];
/// Archive versions a later release writes. A checkpoint of one is read for
/// everything except its calendar data, and the device rebuilds after its
/// update. A portable archive of one is refused: there is no log to fetch the
/// rest from.
pub const PARTIAL_ARCHIVE_VERSIONS: [u16; 1] = [8];

/// What an archive is read for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveUse {
    Checkpoint,
    Portable,
}
pub const WORKSPACE_SETTINGS_VERSION: u16 = 1;
pub const NOTE_PROPERTY_VALUE_VERSION: u16 = 1;
pub const MAX_ENTITY_ID_BYTES: usize = 128;
pub const MAX_TITLE_BYTES: usize = 512;
pub const MAX_SETTING_KEY_BYTES: usize = 128;
pub const MAX_SETTING_TEXT_BYTES: usize = 512;
/// Serialized size cap for the `databaseViews` settings extension. Applying a
/// `SetDatabaseView` evicts the oldest layouts to stay under this, so the cap
/// is a contract every version keeps rather than a limit a newer build may
/// raise.
pub const MAX_DATABASE_VIEWS_BYTES: usize = 256 * 1024;
pub const MAX_REFERENCE_NAME_BYTES: usize = 512;
pub const MAX_REFERENCE_COLOR_BYTES: usize = 64;
pub const MAX_IMAGE_MIME_BYTES: usize = 128;

/// The document types a note attachment may carry besides images, video and
/// audio (ADR-0084).
const ATTACHMENT_DOCUMENT_MIME_TYPES: [&str; 10] = [
    "application/pdf",
    "application/msword",
    "application/vnd.ms-excel",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/vnd.oasis.opendocument.presentation",
];
pub const IMAGE_CONTENT_HASH_BYTES: usize = 64;
/// The cover gradients a note may name. A cover gradient travels as an
/// identifier, never as CSS, so a synced or imported workspace can never make
/// the renderer paint style it did not ship. `apps/workspace/src/features/note-chrome/cover/gradient-model.ts`
/// mirrors this list and owns the paint for each id.
pub const COVER_GRADIENT_IDS: [&str; 12] = [
    "slate", "crimson", "sunset", "gold", "meadow", "lagoon", "ocean", "dusk", "bloom", "aurora",
    "midnight", "orchid",
];

pub const MAX_MEDIA_NAME_BYTES: usize = 200;
pub const MAX_MEDIA_ALT_BYTES: usize = 1_000;
pub const MAX_MEDIA_FOLDER_BYTES: usize = 120;
pub const MAX_NOTE_PROPERTIES: usize = 64;
pub const MAX_PROPERTY_OPTIONS: usize = 64;
pub const MAX_PROPERTY_NAME_BYTES: usize = 80;
pub const MAX_PROPERTY_VALUE_BYTES: usize = 2_000;
pub const MAX_TEMPLATE_NAME_BYTES: usize = 60;
pub const MAX_DOCUMENT_JSON_BYTES: usize = 128 * 1024 * 1024;
pub const MAX_DOCUMENT_MARKDOWN_BYTES: usize = 128 * 1024 * 1024;
pub const MAX_DOCUMENT_NODES: usize = 1_000_000;
pub const MAX_DOCUMENT_DEPTH: usize = 128;
pub const MAX_OPERATION_GROUP: usize = 100_000;
pub const MAX_OPERATION_GROUP_BYTES: usize = 512 * 1024 * 1024;

pub const SETTINGS_FIELDS: [&str; 9] = [
    "settingsVersion",
    "theme",
    "compactSidebar",
    "showPageIcons",
    "rememberLastNote",
    "editorFont",
    "editorLineHeight",
    "showLineNumbers",
    "editorPlaceholder",
];

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum OperationValidationError {
    #[error("unsupported workspace protocol version {0}")]
    UnsupportedProtocol(u16),
    #[error("{field} cannot be empty")]
    Empty { field: &'static str },
    #[error("{field} exceeds {maximum} bytes")]
    TooLong { field: &'static str, maximum: usize },
    #[error("{field} contains unsupported characters")]
    InvalidIdentifier { field: &'static str },
    #[error("timestamp cannot be negative")]
    NegativeTimestamp,
    #[error("document must be a JSON object")]
    InvalidDocument,
    #[error("document exceeds maximum depth {maximum}")]
    DocumentTooDeep { maximum: usize },
    #[error("word count cannot be negative")]
    NegativeWordCount,
    #[error("expected revision must be between 1 and {maximum}")]
    InvalidRevision { maximum: i64 },
    #[error("node cannot be its own parent")]
    SelfParent,
    #[error("node cannot be placed relative to itself")]
    SelfAnchor,
    #[error("unsupported workspace settings version {0}")]
    UnsupportedSettingsVersion(u16),
    #[error("unsupported note property value version {0}")]
    UnsupportedPropertyValueVersion(u16),
    #[error("extension setting {key} collides with a schema field")]
    SettingFieldCollision { key: String },
    #[error("{field} must be positive")]
    NotPositive { field: &'static str },
    #[error("{field} exceeds {maximum} entries")]
    TooMany { field: &'static str, maximum: usize },
    #[error("{field} contains a duplicate {id}")]
    Duplicate { field: &'static str, id: String },
    #[error("{field} contains an unknown reference {id}")]
    UnknownReference { field: &'static str, id: String },
    #[error("property positions must be contiguous from zero")]
    InvalidPropertyPositions,
    #[error("{field} position cannot be negative")]
    NegativePosition { field: &'static str },
    #[error("cover transform is outside its supported range")]
    InvalidCoverTransform,
    #[error("{id} is not a built-in cover gradient")]
    UnknownCoverGradient { id: String },
    #[error("task {id} is detached but still carries a source link")]
    DetachedTaskKeepsSource { id: String },
    #[error("task {id} is not linked from its source document")]
    UnlinkedTaskSource { id: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum ArchiveValidationError {
    #[error("unsupported workspace archive version {0}")]
    UnsupportedArchiveVersion(u16),
    #[error("unsupported workspace protocol version {0}")]
    UnsupportedProtocol(u16),
    #[error("invalid workspace archive: {0}")]
    Invalid(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    Note,
    Folder,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceNode {
    pub id: String,
    pub kind: NodeKind,
    pub parent_id: Option<String>,
    pub rank: i64,
    pub title: String,
    pub icon: Option<String>,
    #[serde(default)]
    pub cover_image_id: Option<String>,
    #[serde(default)]
    pub cover_gradient: Option<String>,
    #[serde(default)]
    pub cover_full_width: bool,
    #[serde(default = "default_cover_position")]
    pub cover_position_x: f64,
    #[serde(default = "default_cover_position")]
    pub cover_position_y: f64,
    #[serde(default = "default_cover_zoom")]
    pub cover_zoom: f64,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    #[serde(default)]
    pub pinned_at: Option<i64>,
    #[serde(default)]
    pub locked_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDocument {
    pub note_id: String,
    pub document_json: Value,
    pub markdown: String,
    pub revision: i64,
    pub word_count: i64,
    /// Present when the note is locked and its body is stored sealed. The
    /// plaintext fields then hold the empty placeholder, and a device that
    /// holds the lock key opens the body on request instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sealed: Option<lock::SealedPayload>,
}

/// The subset of canonical state a renderer needs after specific notes
/// changed underneath it: the current document bodies plus the node records
/// for the same identifiers, so title and placement stay in step.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceDelta {
    pub documents: Vec<WorkspaceDocument>,
    pub nodes: Vec<WorkspaceNode>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct HistoryHeader {
    pub note_id: String,
    pub version_id: String,
    pub created_at: i64,
    pub summary: String,
    pub additions: Option<i64>,
    pub deletions: Option<i64>,
    pub word_count: Option<i64>,
}

/// The product's word rule: whitespace-separated tokens containing at least one
/// alphanumeric character, so markdown punctuation and list bullets do not
/// count as words. Shared by document storage and history capture so a note's
/// word count means the same thing everywhere it is shown.
#[must_use]
pub fn count_words(markdown: &str) -> i64 {
    markdown
        .split_whitespace()
        .filter(|token| token.chars().any(char::is_alphanumeric))
        .count() as i64
}

fn default_cover_position() -> f64 {
    50.0
}

fn default_cover_zoom() -> f64 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceImage {
    pub id: String,
    pub note_id: String,
    pub content_hash: String,
    pub mime_type: String,
    pub byte_size: i64,
    pub width: Option<i64>,
    pub height: Option<i64>,
    pub created_at: i64,
}

impl WorkspaceImage {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("image id", &self.id)?;
        validate_id("note id", &self.note_id)?;
        validate_content_hash(&self.content_hash)?;
        validate_mime_type(&self.mime_type)?;
        if self.byte_size <= 0 {
            return Err(OperationValidationError::NotPositive {
                field: "image byte size",
            });
        }
        for (field, value) in [("image width", self.width), ("image height", self.height)] {
            if value.is_some_and(|value| value <= 0) {
                return Err(OperationValidationError::NotPositive { field });
            }
        }
        validate_timestamp(self.created_at)
    }
}

/// Librarian metadata a person types about one stored file. Keyed by content
/// hash rather than by image row: the same bytes are attached once per note,
/// and detaching an image prunes those rows, which would take the name with
/// them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct MediaMetadata {
    pub content_hash: String,
    pub name: String,
    pub alt: String,
    /// Library folder the file is filed under; blank means the library root.
    #[serde(default)]
    pub folder: String,
    pub updated_at: i64,
}

impl MediaMetadata {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_content_hash(&self.content_hash)?;
        validate_optional_bounded_text("media name", &self.name, MAX_MEDIA_NAME_BYTES)?;
        validate_optional_bounded_text("media alt text", &self.alt, MAX_MEDIA_ALT_BYTES)?;
        validate_optional_bounded_text("media folder", &self.folder, MAX_MEDIA_FOLDER_BYTES)?;
        validate_timestamp(self.updated_at)
    }

    /// A record whose fields are all blank carries nothing; storage drops it
    /// instead of keeping an empty row alive.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.name.trim().is_empty() && self.alt.trim().is_empty() && self.folder.trim().is_empty()
    }
}

pub(crate) fn validate_bounded_text(
    field: &'static str,
    value: &str,
    maximum: usize,
) -> Result<(), OperationValidationError> {
    if value.trim().is_empty() {
        return Err(OperationValidationError::Empty { field });
    }
    if value.len() > maximum {
        return Err(OperationValidationError::TooLong { field, maximum });
    }
    Ok(())
}

fn validate_optional_bounded_text(
    field: &'static str,
    value: &str,
    maximum: usize,
) -> Result<(), OperationValidationError> {
    if value.len() > maximum {
        return Err(OperationValidationError::TooLong { field, maximum });
    }
    Ok(())
}

fn validate_ordered_ids(
    field: &'static str,
    ids: &[String],
    maximum: usize,
) -> Result<(), OperationValidationError> {
    if ids.len() > maximum {
        return Err(OperationValidationError::TooMany { field, maximum });
    }
    let mut unique = BTreeSet::new();
    for id in ids {
        validate_id(field, id)?;
        if !unique.insert(id) {
            return Err(OperationValidationError::Duplicate {
                field,
                id: id.clone(),
            });
        }
    }
    Ok(())
}

/// A task operation that also rewrites the source note must submit a document
/// that still carries the task's link. Anything else would leave the record
/// and the checklist item describing different things.
fn validate_task_document(
    task: &WorkspaceTask,
    document: Option<&TaskSourceDocument>,
) -> Result<(), OperationValidationError> {
    let Some(document) = document else {
        return Ok(());
    };
    document.validate()?;
    let Some(source) = &task.source else {
        return Ok(());
    };
    if source.note_id != document.note_id {
        return Err(OperationValidationError::UnknownReference {
            field: "task source note",
            id: document.note_id.clone(),
        });
    }
    let links = document_task_links(&document.document_json);
    let link = unique_document_task_link(&links, &task.id).ok_or_else(|| {
        OperationValidationError::UnlinkedTaskSource {
            id: task.id.clone(),
        }
    })?;
    if link.block_id != source.block_id {
        return Err(OperationValidationError::UnlinkedTaskSource {
            id: task.id.clone(),
        });
    }
    Ok(())
}

fn validate_content_hash(value: &str) -> Result<(), OperationValidationError> {
    if value.is_empty() {
        return Err(OperationValidationError::Empty {
            field: "content hash",
        });
    }
    if value.len() != IMAGE_CONTENT_HASH_BYTES
        || !value
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    {
        return Err(OperationValidationError::InvalidIdentifier {
            field: "content hash",
        });
    }
    Ok(())
}

fn validate_cover_transform(
    position_x: f64,
    position_y: f64,
    zoom: f64,
) -> Result<(), OperationValidationError> {
    if !position_x.is_finite()
        || !position_y.is_finite()
        || !zoom.is_finite()
        || !(0.0..=100.0).contains(&position_x)
        || !(0.0..=100.0).contains(&position_y)
        || !(1.0..=3.0).contains(&zoom)
    {
        return Err(OperationValidationError::InvalidCoverTransform);
    }
    Ok(())
}

fn validate_cover_gradient(value: &str) -> Result<(), OperationValidationError> {
    if COVER_GRADIENT_IDS.contains(&value) {
        return Ok(());
    }
    Err(OperationValidationError::UnknownCoverGradient {
        id: value.to_owned(),
    })
}

fn validate_mime_type(value: &str) -> Result<(), OperationValidationError> {
    if value.is_empty() {
        return Err(OperationValidationError::Empty { field: "mime type" });
    }
    if value.len() > MAX_IMAGE_MIME_BYTES {
        return Err(OperationValidationError::TooLong {
            field: "mime type",
            maximum: MAX_IMAGE_MIME_BYTES,
        });
    }
    if ATTACHMENT_DOCUMENT_MIME_TYPES.contains(&value) {
        return Ok(());
    }
    let subtype = value
        .strip_prefix("image/")
        .or_else(|| value.strip_prefix("video/"))
        .or_else(|| value.strip_prefix("audio/"))
        .unwrap_or("");
    if subtype.is_empty()
        || !subtype
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'+' | b'.'))
    {
        return Err(OperationValidationError::InvalidIdentifier { field: "mime type" });
    }
    Ok(())
}

/// Collects the ids of every stored-media reference inside a document —
/// `image_ref` nodes and `media` nodes bound to a workspace blob via
/// `refId` — in first-appearance order and without duplicates.
pub fn document_image_ids(value: &Value) -> Vec<String> {
    fn visit(value: &Value, seen: &mut BTreeSet<String>, ids: &mut Vec<String>) {
        let Some(object) = value.as_object() else {
            return;
        };
        let reference = match object.get("type").and_then(Value::as_str) {
            Some("image_ref") => Some("id"),
            Some("media") => Some("refId"),
            _ => None,
        };
        if let Some(attribute) = reference
            && let Some(id) = object
                .get("attrs")
                .and_then(Value::as_object)
                .and_then(|attrs| attrs.get(attribute))
                .and_then(Value::as_str)
            && !id.is_empty()
            && seen.insert(id.into())
        {
            ids.push(id.into());
        }
        if let Some(content) = object.get("content").and_then(Value::as_array) {
            for child in content {
                visit(child, seen, ids);
            }
        }
    }
    let mut seen = BTreeSet::new();
    let mut ids = Vec::new();
    visit(value, &mut seen, &mut ids);
    ids
}

pub(crate) fn validate_id(
    field: &'static str,
    value: &str,
) -> Result<(), OperationValidationError> {
    if value.is_empty() {
        return Err(OperationValidationError::Empty { field });
    }
    if value.len() > MAX_ENTITY_ID_BYTES {
        return Err(OperationValidationError::TooLong {
            field,
            maximum: MAX_ENTITY_ID_BYTES,
        });
    }
    if !value
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(OperationValidationError::InvalidIdentifier { field });
    }
    Ok(())
}

fn validate_optional_id(
    field: &'static str,
    value: &Option<String>,
) -> Result<(), OperationValidationError> {
    match value {
        Some(value) => validate_id(field, value),
        None => Ok(()),
    }
}

pub(crate) fn validate_title(title: &str) -> Result<(), OperationValidationError> {
    if title.trim().is_empty() {
        return Err(OperationValidationError::Empty { field: "title" });
    }
    if title.len() > MAX_TITLE_BYTES {
        return Err(OperationValidationError::TooLong {
            field: "title",
            maximum: MAX_TITLE_BYTES,
        });
    }
    Ok(())
}

fn validate_setting_key(key: &str) -> Result<(), OperationValidationError> {
    if key.trim().is_empty() {
        return Err(OperationValidationError::Empty {
            field: "setting key",
        });
    }
    if key.len() > MAX_SETTING_KEY_BYTES {
        return Err(OperationValidationError::TooLong {
            field: "setting key",
            maximum: MAX_SETTING_KEY_BYTES,
        });
    }
    Ok(())
}

fn validate_setting_text(field: &'static str, value: &str) -> Result<(), OperationValidationError> {
    if value.len() > MAX_SETTING_TEXT_BYTES {
        return Err(OperationValidationError::TooLong {
            field,
            maximum: MAX_SETTING_TEXT_BYTES,
        });
    }
    Ok(())
}

pub(crate) fn validate_revision(revision: i64) -> Result<(), OperationValidationError> {
    if (1..i64::MAX).contains(&revision) {
        Ok(())
    } else {
        Err(OperationValidationError::InvalidRevision {
            maximum: i64::MAX - 1,
        })
    }
}

pub(crate) fn validate_timestamp(at: i64) -> Result<(), OperationValidationError> {
    if at < 0 {
        Err(OperationValidationError::NegativeTimestamp)
    } else {
        Ok(())
    }
}

#[derive(Clone, Copy)]
struct DocumentLimits {
    json_bytes: usize,
    markdown_bytes: usize,
    nodes: usize,
    depth: usize,
}

const DOCUMENT_LIMITS: DocumentLimits = DocumentLimits {
    json_bytes: MAX_DOCUMENT_JSON_BYTES,
    markdown_bytes: MAX_DOCUMENT_MARKDOWN_BYTES,
    nodes: MAX_DOCUMENT_NODES,
    depth: MAX_DOCUMENT_DEPTH,
};

pub(crate) fn validate_document(
    document: &Value,
    markdown: &str,
) -> Result<(), OperationValidationError> {
    validate_document_with_limits(document, markdown, DOCUMENT_LIMITS)
}

fn validate_document_with_limits(
    document: &Value,
    markdown: &str,
    limits: DocumentLimits,
) -> Result<(), OperationValidationError> {
    if !document.is_object() {
        return Err(OperationValidationError::InvalidDocument);
    }
    if markdown.len() > limits.markdown_bytes {
        return Err(OperationValidationError::TooLong {
            field: "document Markdown",
            maximum: limits.markdown_bytes,
        });
    }
    let mut seen = 0usize;
    let mut stack = vec![(document, 1usize)];
    while let Some((value, depth)) = stack.pop() {
        if depth > limits.depth {
            return Err(OperationValidationError::DocumentTooDeep {
                maximum: limits.depth,
            });
        }
        seen = seen.saturating_add(1);
        if seen > limits.nodes {
            return Err(OperationValidationError::TooMany {
                field: "document JSON nodes",
                maximum: limits.nodes,
            });
        }
        match value {
            Value::Array(values) => {
                stack.extend(values.iter().map(|value| (value, depth + 1)));
            }
            Value::Object(values) => {
                stack.extend(values.values().map(|value| (value, depth + 1)));
            }
            _ => {}
        }
    }
    let mut counter = BoundedWriter::new(limits.json_bytes);
    serde_json::to_writer(&mut counter, document).map_err(|_| OperationValidationError::TooLong {
        field: "document JSON",
        maximum: limits.json_bytes,
    })
}

struct BoundedWriter {
    written: usize,
    maximum: usize,
}

impl BoundedWriter {
    fn new(maximum: usize) -> Self {
        Self {
            written: 0,
            maximum,
        }
    }
}

impl io::Write for BoundedWriter {
    fn write(&mut self, buffer: &[u8]) -> io::Result<usize> {
        if self.written.saturating_add(buffer.len()) > self.maximum {
            return Err(io::Error::new(
                io::ErrorKind::FileTooLarge,
                "document JSON exceeds its byte limit",
            ));
        }
        self.written += buffer.len();
        Ok(buffer.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn validate_parent(id: &str, parent_id: &Option<String>) -> Result<(), OperationValidationError> {
    if parent_id.as_deref() == Some(id) {
        Err(OperationValidationError::SelfParent)
    } else {
        Ok(())
    }
}

fn validate_placement(id: &str, placement: &NodePlacement) -> Result<(), OperationValidationError> {
    validate_optional_id("parent id", &placement.parent_id)?;
    validate_parent(id, &placement.parent_id)?;
    let anchor_id = match &placement.position {
        NodePosition::First | NodePosition::Last => return Ok(()),
        NodePosition::Before { anchor_id } | NodePosition::After { anchor_id } => anchor_id,
    };
    validate_id("anchor id", anchor_id)?;
    if anchor_id == id {
        Err(OperationValidationError::SelfAnchor)
    } else {
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EntityRevision {
    pub id: String,
    pub revision: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct NodeRankChange {
    pub id: String,
    pub parent_id: Option<String>,
    pub rank: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct OperationAck {
    pub applied: usize,
    pub revisions: Vec<EntityRevision>,
    pub rank_changes: Vec<NodeRankChange>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub note_id: String,
    pub title: String,
    pub snippet: String,
    pub score: f64,
}

#[cfg(test)]
mod tests;
