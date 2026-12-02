use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use skriuw_domain::{
    SyncPullResponse, SyncPushRequest, SyncPushResponse, WorkspaceCheckpoint,
    WorkspaceEncryptionMarker,
};
use thiserror::Error;

/// Cancellation signal shared between the coordinator and in-flight transport
/// calls. `shutdown` is permanent; `interrupt` is cleared at the start of the
/// next cycle so logout or session expiry stops the current network call
/// without disabling future work.
#[derive(Clone, Default)]
pub struct SyncCancellation {
    shutdown: Arc<AtomicBool>,
    interrupt: Arc<AtomicBool>,
}

impl SyncCancellation {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn is_cancelled(&self) -> bool {
        self.shutdown.load(Ordering::SeqCst) || self.interrupt.load(Ordering::SeqCst)
    }

    #[must_use]
    pub fn is_shutdown(&self) -> bool {
        self.shutdown.load(Ordering::SeqCst)
    }

    pub fn shutdown(&self) {
        self.shutdown.store(true, Ordering::SeqCst);
    }

    pub fn interrupt(&self) {
        self.interrupt.store(true, Ordering::SeqCst);
    }

    pub fn clear_interrupt(&self) {
        self.interrupt.store(false, Ordering::SeqCst);
    }
}

/// Stable classification of transport failures. The coordinator's retry,
/// pause, and status behavior depends only on this classification, never on
/// message strings.
#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum TransportError {
    #[error("sync session is missing or expired")]
    AuthenticationRequired,
    #[error("device is not authorized for this workspace")]
    AuthorizationDenied,
    #[error("sync request was rejected as invalid: {0}")]
    Validation(String),
    #[error("sync request conflicts with the server log: {0}")]
    Conflict(String),
    #[error("sync request was rate limited")]
    RateLimited { retry_after_ms: Option<i64> },
    #[error("transient sync transport failure: {0}")]
    Transient(String),
    #[error("sync server failure")]
    Server { retry_after_ms: Option<i64> },
    #[error("sync request was cancelled")]
    Cancelled,
    #[error("unsupported sync protocol version {0}")]
    UnsupportedProtocol(u16),
    /// The server compacted the ordered log below this device's cursor; the
    /// device must rebuild from a checkpoint before it can pull again.
    #[error("sync log was truncated below the device cursor")]
    LogTruncated,
    /// The response exceeded what this client is willing to buffer. The
    /// cycle shrinks its pull page and retries.
    #[error("sync response exceeded the client size limit")]
    ResponseTooLarge,
    /// The service does not serve this route at all, which means it is older
    /// than this client. Retrying cannot help: the caller decides whether the
    /// work can proceed without the route or must stop visibly.
    #[error("this Skriuw cloud server does not serve the requested sync route")]
    RouteUnavailable,
}

impl TransportError {
    #[must_use]
    pub fn is_retryable(&self) -> bool {
        matches!(
            self,
            Self::RateLimited { .. }
                | Self::Transient(_)
                | Self::Server { .. }
                | Self::ResponseTooLarge
        )
    }

    #[must_use]
    pub fn retry_hint_ms(&self) -> Option<i64> {
        match self {
            Self::RateLimited { retry_after_ms } | Self::Server { retry_after_ms } => {
                *retry_after_ms
            }
            _ => None,
        }
    }
}

/// Narrow push/pull boundary around the generated v1 sync contracts.
///
/// Implementations own connection handling, authentication material, and
/// bounded request timeouts. Request and batch sizes are bounded by the domain
/// contract (`MAX_SYNC_BATCH_OPERATIONS`, `MAX_SYNC_BATCH_BYTES`,
/// `MAX_SYNC_PULL_OPERATIONS`); the coordinator never submits an unvalidated
/// request and never trusts an unvalidated response. Implementations must
/// observe `cancellation` and return `TransportError::Cancelled` promptly.
pub trait SyncTransport: Send + Sync {
    fn push(
        &self,
        workspace_id: &str,
        request: &SyncPushRequest,
        cancellation: &SyncCancellation,
    ) -> Result<SyncPushResponse, TransportError>;

    fn pull(
        &self,
        workspace_id: &str,
        after_server_sequence: u64,
        limit: usize,
        cancellation: &SyncCancellation,
    ) -> Result<SyncPullResponse, TransportError>;

    /// Reports whether a chunk is already stored, so an interrupted upload
    /// resumes by sending only what is missing.
    fn has_chunk(
        &self,
        workspace_id: &str,
        digest: &str,
        cancellation: &SyncCancellation,
    ) -> Result<bool, TransportError>;

    fn put_chunk(
        &self,
        workspace_id: &str,
        digest: &str,
        bytes: &[u8],
        cancellation: &SyncCancellation,
    ) -> Result<(), TransportError>;

    fn get_chunk(
        &self,
        workspace_id: &str,
        digest: &str,
        cancellation: &SyncCancellation,
    ) -> Result<Vec<u8>, TransportError>;

    /// Returns the latest published checkpoint record, or `None` when the
    /// workspace has never published one.
    fn latest_checkpoint(
        &self,
        workspace_id: &str,
        cancellation: &SyncCancellation,
    ) -> Result<Option<WorkspaceCheckpoint>, TransportError>;

    /// Publishes a checkpoint whose content chunks are already stored. The
    /// server refuses a checkpoint referencing missing content, so an
    /// incomplete checkpoint is never discoverable.
    fn publish_checkpoint(
        &self,
        workspace_id: &str,
        checkpoint: &WorkspaceCheckpoint,
        cancellation: &SyncCancellation,
    ) -> Result<(), TransportError>;

    /// The service's record of whether this workspace is end-to-end
    /// encrypted and under which key. Clients read it before anything leaves
    /// the device, so a device without the key never uploads plaintext into an
    /// encrypted workspace.
    fn workspace_encryption(
        &self,
        workspace_id: &str,
        cancellation: &SyncCancellation,
    ) -> Result<Option<WorkspaceEncryptionMarker>, TransportError>;

    /// Asks the service to record `key_id` as the workspace key. The record
    /// is write-once: the returned marker names whichever key reached the
    /// service first, so the caller compares it with its own to learn whether
    /// it won.
    fn claim_workspace_encryption(
        &self,
        workspace_id: &str,
        scheme: &str,
        key_id: &str,
        cancellation: &SyncCancellation,
    ) -> Result<WorkspaceEncryptionMarker, TransportError>;

    /// Advances this device's server-side cursor so retention knows which
    /// operations every active device has already received.
    fn acknowledge(
        &self,
        workspace_id: &str,
        device_id: &str,
        server_sequence: u64,
        cancellation: &SyncCancellation,
    ) -> Result<AcknowledgementReceipt, TransportError>;
}

/// What a Worker answers to an acknowledge. An older Worker answers none of
/// it, and a field that is missing or malformed reads as `None` without
/// failing the acknowledge.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AcknowledgementReceipt {
    pub lowest_active_capability: Option<u16>,
    pub active_devices: Option<u32>,
    pub worker_contract: Option<u16>,
    pub last_client_sequence: Option<u64>,
}

impl AcknowledgementReceipt {
    #[must_use]
    pub fn from_body(body: &serde_json::Value) -> Self {
        let number = |key: &str| body.get(key).and_then(serde_json::Value::as_u64);
        Self {
            lowest_active_capability: number("lowestActiveCapability")
                .and_then(|value| u16::try_from(value).ok()),
            active_devices: number("activeDevices").and_then(|value| u32::try_from(value).ok()),
            worker_contract: number("workerContract").and_then(|value| u16::try_from(value).ok()),
            last_client_sequence: number("lastClientSequence"),
        }
    }
}

/// Millisecond clock seam so cycle behavior, lease expiry, and backoff are
/// deterministic under test.
pub trait SyncClock: Send + Sync {
    fn now_ms(&self) -> i64;
}

#[cfg(not(target_arch = "wasm32"))]
#[derive(Debug, Clone, Copy, Default)]
pub struct SystemClock;

#[cfg(not(target_arch = "wasm32"))]
impl SyncClock for SystemClock {
    fn now_ms(&self) -> i64 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|duration| duration.as_millis() as i64)
            .unwrap_or(0)
    }
}
