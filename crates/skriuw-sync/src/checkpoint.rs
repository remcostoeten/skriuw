use skriuw_domain::{MAX_SYNC_BATCH_OPERATIONS, WorkspaceCheckpoint};
use skriuw_storage::{
    StorageError, SyncConnection, WorkspaceMaintenance, WorkspaceSeal, WorkspaceSyncQueue,
};

use crate::{
    backoff::SyncBackoff,
    content::{download_content, upload_missing_chunks},
    cycle::{
        BLOCKED_REASON_AUTHORIZATION_DENIED, BLOCKED_REASON_ENCRYPTION_DOWNGRADE_REFUSED,
        BLOCKED_REASON_ENCRYPTION_KEY_REQUIRED, BLOCKED_REASON_LOG_TRUNCATED,
        BLOCKED_REASON_LOG_TRUNCATED_WITHOUT_CHECKPOINT, BLOCKED_REASON_QUOTA_EXCEEDED,
        BLOCKED_REASON_REJECTED_CHECKPOINT, BLOCKED_REASON_SERVER_TOO_OLD, SyncCycleConfig,
        SyncCycleOutcome, SyncStatus, encryption_mismatch, refused_by_encrypted_workspace,
        storage_failure,
    },
    http::{VALIDATION_DETAIL_QUOTA_EXCEEDED, VALIDATION_DETAIL_WORKSPACE_ENCRYPTED},
    seal::WorkspaceSealer,
    transport::{SyncCancellation, SyncClock, SyncTransport, TransportError},
};

/// Checkpoint publication policy. The interval grows with the size of the
/// latest checkpoint, so a large workspace uploads about as much per operation
/// as a small one: `ceil(size / bytes_per_operation)` operations, clamped
/// between the minimum and the maximum. A quiet workspace still publishes once
/// a day when the minimum has passed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CheckpointPublicationConfig {
    pub minimum_interval_operations: u64,
    pub bytes_per_operation: u64,
    pub maximum_interval_operations: u64,
    pub daily_interval_ms: i64,
}

impl Default for CheckpointPublicationConfig {
    fn default() -> Self {
        Self {
            minimum_interval_operations: MAX_SYNC_BATCH_OPERATIONS as u64,
            bytes_per_operation: 16 * 1024,
            maximum_interval_operations: 4_096,
            daily_interval_ms: 24 * 60 * 60 * 1_000,
        }
    }
}

impl CheckpointPublicationConfig {
    /// Operations between checkpoints for a latest checkpoint of `bytes`.
    #[must_use]
    pub fn interval(&self, bytes: u64) -> u64 {
        bytes.div_ceil(self.bytes_per_operation.max(1)).clamp(
            self.minimum_interval_operations,
            self.maximum_interval_operations
                .max(self.minimum_interval_operations),
        )
    }

    fn is_due(&self, latest: &KnownCheckpoint, cursor: u64, now_ms: i64) -> bool {
        if latest.server_sequence == 0 {
            return true;
        }
        let operations = cursor.saturating_sub(latest.server_sequence);
        let age = now_ms.saturating_sub(latest.created_at).max(0);
        operations >= self.interval(latest.bytes)
            || (operations >= self.minimum_interval_operations && age >= self.daily_interval_ms)
    }
}

/// What this process knows of the latest checkpoint on the server.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
struct KnownCheckpoint {
    server_sequence: u64,
    bytes: u64,
    created_at: i64,
}

impl KnownCheckpoint {
    fn of(checkpoint: Option<&WorkspaceCheckpoint>) -> Self {
        checkpoint.map_or_else(Self::default, |checkpoint| Self {
            server_sequence: checkpoint.server_sequence,
            bytes: checkpoint.content.total_byte_length,
            created_at: checkpoint.created_at,
        })
    }
}

/// Per-process memory of the latest checkpoint sequence the server is known
/// to hold. `None` means it has not been fetched yet; `Some(0)` means the
/// server reported no checkpoint. The server record stays the single durable
/// source of truth and is re-fetched after every restart.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct CheckpointPublicationState {
    latest_known: Option<KnownCheckpoint>,
}

impl CheckpointPublicationState {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }
}

/// Hydrate a freshly connected device from the latest published checkpoint so
/// it replays only the ordered tail. Callers gate this on a zero cursor and an
/// empty outbox; the durable `hydrate_from_checkpoint` port re-checks both, so
/// a race with a local commit skips hydration instead of discarding work.
/// Borrowed capabilities for one hydration attempt, so the rebuild path
/// carries the same shape as publication instead of an argument list.
pub(crate) struct CheckpointHydration<'a> {
    pub queue: &'a dyn WorkspaceSyncQueue,
    pub transport: &'a dyn SyncTransport,
    pub clock: &'a dyn SyncClock,
    pub cancellation: &'a SyncCancellation,
    pub config: &'a SyncCycleConfig,
    pub connection: &'a SyncConnection,
    pub sealer: Option<&'a WorkspaceSealer>,
}

pub(crate) fn hydrate_from_latest_checkpoint(
    hydration: &CheckpointHydration<'_>,
    backoff: &mut SyncBackoff,
) -> Result<bool, SyncCycleOutcome> {
    let CheckpointHydration {
        queue,
        transport,
        clock,
        cancellation,
        config,
        connection,
        ..
    } = *hydration;
    if cancellation.is_cancelled() {
        return Err(SyncCycleOutcome::retry(SyncStatus::Pending, clock.now_ms()));
    }
    let checkpoint = transport
        .latest_checkpoint(&connection.workspace_id, cancellation)
        .map_err(|error| checkpoint_failure(clock, backoff, config, &error))?;
    let Some(checkpoint) = checkpoint else {
        return Ok(false);
    };
    let archive = fetch_verified_archive(hydration, backoff, &checkpoint)?;
    match queue.hydrate_from_checkpoint(&archive, checkpoint.server_sequence) {
        Ok(_) => {
            backoff.reset();
            Ok(true)
        }
        Err(StorageError::InvalidOperation(_)) => Ok(false),
        Err(error) => Err(storage_failure(clock, backoff, config, &error)),
    }
}

/// Rebuild an already-connected device whose cursor fell below the server's
/// compaction floor. The push phase has already drained the outbox, so the
/// durable port only has to refuse the race with a local commit; a workspace
/// without any checkpoint cannot recover and stays visibly blocked.
pub(crate) fn rehydrate_from_latest_checkpoint(
    hydration: &CheckpointHydration<'_>,
    backoff: &mut SyncBackoff,
) -> Result<(), SyncCycleOutcome> {
    let CheckpointHydration {
        queue,
        transport,
        clock,
        cancellation,
        config,
        connection,
        ..
    } = *hydration;
    if cancellation.is_cancelled() {
        return Err(SyncCycleOutcome::retry(SyncStatus::Pending, clock.now_ms()));
    }
    let checkpoint = transport
        .latest_checkpoint(&connection.workspace_id, cancellation)
        .map_err(|error| checkpoint_failure(clock, backoff, config, &error))?;
    let Some(checkpoint) = checkpoint else {
        return Err(blocked(
            clock,
            config,
            BLOCKED_REASON_LOG_TRUNCATED_WITHOUT_CHECKPOINT,
            "the cloud compacted operations this device has not received and holds no checkpoint to rebuild from",
        ));
    };
    let archive = fetch_verified_archive(hydration, backoff, &checkpoint)?;
    match queue.rehydrate_from_checkpoint(&archive, checkpoint.server_sequence) {
        Ok(_) => {
            backoff.reset();
            Ok(())
        }
        Err(StorageError::InvalidOperation(detail)) => Err(blocked(
            clock,
            config,
            BLOCKED_REASON_LOG_TRUNCATED,
            &detail,
        )),
        Err(error) => Err(storage_failure(clock, backoff, config, &error)),
    }
}

fn fetch_verified_archive(
    hydration: &CheckpointHydration<'_>,
    backoff: &mut SyncBackoff,
    checkpoint: &WorkspaceCheckpoint,
) -> Result<skriuw_domain::WorkspaceArchive, SyncCycleOutcome> {
    let CheckpointHydration {
        transport,
        clock,
        cancellation,
        config,
        connection,
        sealer,
        ..
    } = *hydration;
    if checkpoint.workspace_id != connection.workspace_id {
        return Err(rejected(
            clock,
            config,
            "the latest checkpoint names another workspace",
        ));
    }
    if checkpoint.server_sequence == 0 {
        return Err(rejected(
            clock,
            config,
            "the latest checkpoint has no server sequence",
        ));
    }
    let bytes = download_content(
        transport,
        &connection.workspace_id,
        &checkpoint.content,
        cancellation,
    )
    .map_err(|error| checkpoint_failure(clock, backoff, config, &error))?;
    if checkpoint.seal.is_none() {
        if sealer.is_some() {
            return Err(blocked(
                clock,
                config,
                BLOCKED_REASON_ENCRYPTION_DOWNGRADE_REFUSED,
                &format!(
                    "the cloud offered an unencrypted checkpoint at sequence {} for this encrypted workspace; it was refused",
                    checkpoint.server_sequence
                ),
            ));
        }
        return checkpoint
            .verify_content(&bytes)
            .map_err(|error| rejected(clock, config, &error.to_string()));
    }
    let Some(sealer) = sealer else {
        return Err(blocked(
            clock,
            config,
            BLOCKED_REASON_ENCRYPTION_KEY_REQUIRED,
            "this workspace's cloud copy is encrypted; enter its recovery code to rebuild from it",
        ));
    };
    checkpoint
        .verify_sealed_content(&bytes)
        .map_err(|error| rejected(clock, config, &error.to_string()))?;
    let opened = sealer
        .open_archive(checkpoint, &bytes)
        .map_err(|error| checkpoint_failure(clock, backoff, config, &error))?;
    checkpoint
        .read_archive(&opened)
        .map_err(|error| rejected(clock, config, &error.to_string()))
}

/// Borrowed capabilities and configuration for one publication attempt; the
/// mutable backoff and policy state stay separate so the coordinator owns
/// them across cycles.
pub struct CheckpointPublication<'a> {
    pub queue: &'a dyn WorkspaceSyncQueue,
    pub workspace: &'a dyn WorkspaceMaintenance,
    pub transport: &'a dyn SyncTransport,
    pub clock: &'a dyn SyncClock,
    pub cancellation: &'a SyncCancellation,
    pub cycle_config: &'a SyncCycleConfig,
    pub config: &'a CheckpointPublicationConfig,
}

/// Publish a checkpoint of the converged local workspace when the publication
/// policy says one is due. Returns `None` when the workspace is up to date
/// with the policy (nothing was due, a local commit raced the export, or a
/// checkpoint was published); returns a failure outcome so publication
/// problems surface through the normal status projection without disturbing
/// later push/pull cycles.
pub fn run_checkpoint_publication(
    publication: &CheckpointPublication<'_>,
    backoff: &mut SyncBackoff,
    state: &mut CheckpointPublicationState,
) -> Option<SyncCycleOutcome> {
    let CheckpointPublication {
        queue,
        workspace,
        transport,
        clock,
        cancellation,
        cycle_config,
        config,
    } = *publication;
    if cancellation.is_cancelled() {
        return None;
    }
    let connection = match queue.sync_connection() {
        Ok(Some(connection)) => connection,
        Ok(None) => return None,
        Err(error) => return Some(storage_failure(clock, backoff, cycle_config, &error)),
    };
    let cursor = connection.observed_server_sequence;
    if cursor == 0 || connection.archive_incomplete.is_some() {
        return None;
    }
    match queue.deferred_operation_count() {
        Ok(0) => {}
        Ok(_) => return None,
        Err(error) => return Some(storage_failure(clock, backoff, cycle_config, &error)),
    }
    let seal = match queue.workspace_seal() {
        Ok(seal) => seal,
        Err(error) => return Some(storage_failure(clock, backoff, cycle_config, &error)),
    };
    let sealer = match &seal {
        Some(seal) => match WorkspaceSealer::from_seal(&connection.workspace_id, seal) {
            Ok(sealer) => Some(sealer),
            Err(error) => {
                return Some(blocked(
                    clock,
                    cycle_config,
                    BLOCKED_REASON_ENCRYPTION_KEY_REQUIRED,
                    &error.to_string(),
                ));
            }
        },
        None => None,
    };

    let known = match state.latest_known {
        Some(known) => known,
        None => match transport.latest_checkpoint(&connection.workspace_id, cancellation) {
            Ok(checkpoint) => *state
                .latest_known
                .insert(KnownCheckpoint::of(checkpoint.as_ref())),
            Err(error) => {
                return Some(checkpoint_failure(clock, backoff, cycle_config, &error));
            }
        },
    };
    // A workspace that just enabled encryption publishes at once: the sealed
    // checkpoint is what lets the service compact its remaining plaintext
    // operations away, so it cannot wait for the usual interval.
    let migrating = seal
        .as_ref()
        .is_some_and(|seal| seal.sealed_checkpoint_at.is_none());
    if !migrating && !config.is_due(&known, cursor, clock.now_ms()) {
        return None;
    }
    if !migrating && known.server_sequence > 0 {
        match transport.latest_checkpoint(&connection.workspace_id, cancellation) {
            Ok(checkpoint) => {
                let fresh = KnownCheckpoint::of(checkpoint.as_ref());
                state.latest_known = Some(fresh);
                if fresh.server_sequence != known.server_sequence {
                    return None;
                }
            }
            Err(error) => return Some(checkpoint_failure(clock, backoff, cycle_config, &error)),
        }
    }
    match transport.workspace_encryption(&connection.workspace_id, cancellation) {
        Ok(marker) => {
            if let Some((reason, detail)) = encryption_mismatch(sealer.as_ref(), marker.as_ref()) {
                return Some(blocked(clock, cycle_config, reason, &detail));
            }
        }
        // A cloud without the encryption record predates encryption, so a
        // device that holds no key publishes the plaintext checkpoint it
        // always did; one that holds a key stops rather than publish a
        // checkpoint the workspace's key state cannot be checked against.
        Err(TransportError::RouteUnavailable) if sealer.is_none() => {}
        Err(error) => return Some(checkpoint_failure(clock, backoff, cycle_config, &error)),
    }

    let archive = match workspace.export_checkpoint_archive(clock.now_ms().max(1)) {
        Ok(archive) => archive,
        Err(error) => return Some(storage_failure(clock, backoff, cycle_config, &error)),
    };
    match queue.has_pending_sync_operations() {
        Ok(false) => {}
        Ok(true) => return None,
        Err(error) => return Some(storage_failure(clock, backoff, cycle_config, &error)),
    }

    let (checkpoint, bytes) = match build_checkpoint(
        &connection.workspace_id,
        cursor,
        clock.now_ms().max(0),
        &archive,
        sealer.as_ref(),
    ) {
        Ok(built) => built,
        Err(error) => return Some(rejected(clock, cycle_config, &error)),
    };
    if let Err(error) = upload_missing_chunks(
        transport,
        &connection.workspace_id,
        &checkpoint.content,
        &bytes,
        cancellation,
    ) {
        return Some(checkpoint_failure(clock, backoff, cycle_config, &error));
    }
    if let Err(error) =
        transport.publish_checkpoint(&connection.workspace_id, &checkpoint, cancellation)
    {
        return Some(checkpoint_failure(clock, backoff, cycle_config, &error));
    }
    state.latest_known = Some(KnownCheckpoint::of(Some(&checkpoint)));
    if let Some(seal) = seal
        && seal.sealed_checkpoint_at.is_none()
        && let Err(error) = queue.set_workspace_seal(&WorkspaceSeal {
            sealed_checkpoint_at: Some(clock.now_ms().max(0)),
            ..seal
        })
    {
        return Some(storage_failure(clock, backoff, cycle_config, &error));
    }
    backoff.reset();
    None
}

/// Builds either a plaintext or a sealed checkpoint over the same exported
/// archive, so the publication policy above never has to branch on it.
fn build_checkpoint(
    workspace_id: &str,
    server_sequence: u64,
    created_at: i64,
    archive: &skriuw_domain::WorkspaceArchive,
    sealer: Option<&WorkspaceSealer>,
) -> Result<(WorkspaceCheckpoint, Vec<u8>), String> {
    let (plaintext, bytes) =
        WorkspaceCheckpoint::build(workspace_id, server_sequence, created_at, archive)
            .map_err(|error| error.to_string())?;
    let Some(sealer) = sealer else {
        return Ok((plaintext, bytes));
    };
    let (seal, ciphertext) = sealer
        .seal_archive(server_sequence, &bytes)
        .map_err(|error| error.to_string())?;
    let checkpoint = WorkspaceCheckpoint::sealed(
        workspace_id,
        server_sequence,
        created_at,
        plaintext.archive_version,
        seal,
        &ciphertext,
    )
    .map_err(|error| error.to_string())?;
    Ok((checkpoint, ciphertext))
}

fn rejected(clock: &dyn SyncClock, config: &SyncCycleConfig, detail: &str) -> SyncCycleOutcome {
    blocked(clock, config, BLOCKED_REASON_REJECTED_CHECKPOINT, detail)
}

fn blocked(
    clock: &dyn SyncClock,
    config: &SyncCycleConfig,
    reason: &str,
    detail: &str,
) -> SyncCycleOutcome {
    let retry_at = clock.now_ms().saturating_add(config.blocked_retry_delay_ms);
    SyncCycleOutcome::retry(SyncStatus::blocked(reason, detail), retry_at)
}

fn checkpoint_failure(
    clock: &dyn SyncClock,
    backoff: &mut SyncBackoff,
    config: &SyncCycleConfig,
    error: &TransportError,
) -> SyncCycleOutcome {
    let now = clock.now_ms();
    match error {
        TransportError::Cancelled => SyncCycleOutcome::retry(SyncStatus::Pending, now),
        TransportError::AuthenticationRequired => {
            SyncCycleOutcome::settled(SyncStatus::AuthenticationRequired)
        }
        TransportError::AuthorizationDenied => blocked(
            clock,
            config,
            BLOCKED_REASON_AUTHORIZATION_DENIED,
            &error.to_string(),
        ),
        TransportError::RouteUnavailable => blocked(
            clock,
            config,
            BLOCKED_REASON_SERVER_TOO_OLD,
            "this Skriuw cloud server is older than this app and cannot confirm the workspace encryption key; nothing was published",
        ),
        TransportError::Validation(detail) if detail == VALIDATION_DETAIL_WORKSPACE_ENCRYPTED => {
            let (reason, detail) = refused_by_encrypted_workspace(false);
            blocked(clock, config, reason, detail)
        }
        TransportError::Validation(detail) if detail == VALIDATION_DETAIL_QUOTA_EXCEEDED => {
            blocked(
                clock,
                config,
                BLOCKED_REASON_QUOTA_EXCEEDED,
                "cloud storage for this workspace is full",
            )
        }
        TransportError::Validation(_)
        | TransportError::Conflict(_)
        | TransportError::UnsupportedProtocol(_)
        | TransportError::LogTruncated => rejected(clock, config, &error.to_string()),
        TransportError::RateLimited { .. }
        | TransportError::Transient(_)
        | TransportError::Server { .. }
        | TransportError::ResponseTooLarge => {
            let retry_at = now.saturating_add(backoff.next_delay_ms(error.retry_hint_ms()));
            SyncCycleOutcome::retry(
                SyncStatus::Retrying {
                    next_attempt_at: retry_at,
                },
                retry_at,
            )
        }
    }
}
