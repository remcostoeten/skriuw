//! The protocol capability latch and the operations deferred behind it.

use super::received::{ReceivedOutcome, apply_known_remote, insert_received_operation};
use super::sql_sequence;
use crate::error::{backend, json_backend};
use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    CLIENT_SYNC_CAPABILITY, GateFacts, LOCAL_CALENDAR_CAPABILITY, ReplicatedWorkspaceOperation,
    SYNC_CAPABILITY_VIEW_VERSION, SyncCapabilityView, SyncConflictReason, SyncOperationPayload,
    WorkspaceArchive, WorkspaceOperation, WorkspaceOperationEnvelope, new_operation_gate,
};
use skriuw_storage::{DiagnosticContext, RemoteSyncApplyOutcome, StorageError};

pub(crate) const DEFERRED_BEHIND: &str = "behind_deferred";

pub(super) struct CapabilityRow {
    pub(super) connected: bool,
    pub(super) lowest_peer: Option<u16>,
    pub(super) recorded_at: Option<i64>,
    pub(super) accepted_at: Option<i64>,
    pub(super) worker_contract: Option<u16>,
    pub(super) latched: u16,
    pub(super) archive_incomplete: Option<u16>,
}

pub(super) fn read_capability_row(
    connection: &rusqlite::Connection,
) -> Result<CapabilityRow, StorageError> {
    let row = connection
        .query_row(
            "SELECT disconnected_at IS NULL, lowest_peer_capability, peer_capability_at, \
             peer_pause_accepted_at, worker_contract, latched_capability, archive_incomplete \
             FROM sync_connection WHERE singleton = 1",
            [],
            |row| {
                Ok(CapabilityRow {
                    connected: row.get(0)?,
                    lowest_peer: row.get(1)?,
                    recorded_at: row.get(2)?,
                    accepted_at: row.get(3)?,
                    worker_contract: row.get(4)?,
                    latched: row.get(5)?,
                    archive_incomplete: row.get(6)?,
                })
            },
        )
        .optional()
        .map_err(backend)?;
    Ok(row.unwrap_or(CapabilityRow {
        connected: false,
        lowest_peer: None,
        recorded_at: None,
        accepted_at: None,
        worker_contract: None,
        latched: CLIENT_SYNC_CAPABILITY,
        archive_incomplete: None,
    }))
}

/// Refuses a local calendar write that would reach the log while an older
/// device or Worker could not hold it, and latches the gate open once one is
/// written (D48).
pub(crate) fn require_calendar_gate(transaction: &Transaction<'_>) -> Result<(), StorageError> {
    if read_sync_capability(transaction)?.new_operations != skriuw_domain::NewOperationGate::Open {
        return Err(StorageError::InvalidOperation(
            "calendar writing is locked until every device is updated".into(),
        ));
    }
    latch_capability(transaction, LOCAL_CALENDAR_CAPABILITY)
}

/// The capability projection the renderer reads at startup and after a
/// change set says it moved. A workspace that does not sync is never locked.
pub(crate) fn read_sync_capability(
    connection: &rusqlite::Connection,
) -> Result<SyncCapabilityView, StorageError> {
    let row = read_capability_row(connection)?;
    let deferred = connection
        .query_row(
            "SELECT COUNT(*) FROM sync_received_operations WHERE outcome = 'deferred'",
            [],
            |row| row.get(0),
        )
        .map_err(backend)?;
    let facts = GateFacts {
        connected: row.connected,
        worker_contract: row.worker_contract,
        lowest_peer: row.lowest_peer,
        recorded_at: row.recorded_at,
        accepted_at: row.accepted_at,
        latched: row.latched,
    };
    Ok(SyncCapabilityView {
        view_version: SYNC_CAPABILITY_VIEW_VERSION,
        own_capability: CLIENT_SYNC_CAPABILITY,
        lowest_peer_capability: row.lowest_peer,
        peer_capability_at: row.recorded_at,
        pause_accepted_at: row.accepted_at,
        deferred,
        archive_incomplete: row.archive_incomplete,
        // Storage has no clock on every target; the record is refreshed by each acknowledge.
        new_operations: new_operation_gate(
            &facts,
            LOCAL_CALENDAR_CAPABILITY,
            row.recorded_at.unwrap_or_default(),
        ),
    })
}

/// A checkpoint from a later release is held in part until this device can
/// read it whole. Set and cleared in the transaction that hydrates.
pub(super) fn record_archive_version(
    transaction: &Transaction<'_>,
    archive: &WorkspaceArchive,
) -> Result<(), StorageError> {
    let incomplete = archive.is_partial().then_some(archive.archive_version);
    transaction
        .execute(
            "UPDATE sync_connection SET archive_incomplete = ?1 WHERE singleton = 1",
            [incomplete],
        )
        .map_err(backend)?;
    let level = match archive.archive_version {
        7 => LOCAL_CALENDAR_CAPABILITY,
        8 => LOCAL_CALENDAR_CAPABILITY + 1,
        _ => 1,
    };
    latch_capability(transaction, level)?;
    crate::calendar::replicate_held_calendars(transaction)
}

/// Raises the capability latch of this connection. It never falls, so a
/// workspace that holds operations of a level keeps its gate open for them
/// whatever an old device or a rolled back Worker reports later.
pub(crate) fn latch_capability(
    transaction: &Transaction<'_>,
    level: u16,
) -> Result<(), StorageError> {
    if level <= 1 {
        return Ok(());
    }
    transaction
        .execute(
            "UPDATE sync_connection SET latched_capability = MAX(latched_capability, ?1) \
             WHERE singleton = 1",
            [level],
        )
        .map_err(backend)?;
    Ok(())
}

pub(super) struct DeferredRow {
    pub(super) operation: ReplicatedWorkspaceOperation,
    pub(super) raw: serde_json::Value,
}

fn deferred_rows(transaction: &Transaction<'_>) -> Result<Vec<DeferredRow>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT operation_id, device_id, client_sequence, base_server_sequence, \
             server_sequence, operation_json FROM sync_received_operations \
             WHERE outcome = 'deferred' ORDER BY server_sequence",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
                row.get::<_, i64>(3)?,
                row.get::<_, i64>(4)?,
                row.get::<_, String>(5)?,
            ))
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    rows.into_iter()
        .map(|(operation_id, device_id, client, base, server, json)| {
            let raw: serde_json::Value = serde_json::from_str(&json).map_err(json_backend)?;
            let payload = match skriuw_domain::decode_envelope_value(raw.clone()) {
                Ok(skriuw_domain::DecodedEnvelope::Known(envelope)) => {
                    SyncOperationPayload::inline(*envelope)
                }
                Ok(skriuw_domain::DecodedEnvelope::Unreadable(unreadable)) => {
                    SyncOperationPayload::Unreadable(Box::new(unreadable))
                }
                Err(error) => return Err(StorageError::InvalidOperation(error.to_string())),
            };
            Ok(DeferredRow {
                operation: ReplicatedWorkspaceOperation {
                    operation_id,
                    device_id,
                    client_sequence: u64::try_from(client).unwrap_or_default(),
                    base_server_sequence: u64::try_from(base).unwrap_or_default(),
                    server_sequence: u64::try_from(server).unwrap_or_default(),
                    payload,
                },
                raw,
            })
        })
        .collect()
}

/// Whether an operation received after `server_sequence` already wrote a
/// field the replayed operation writes. Heads cannot answer this, because they
/// are pruned at the cursor.
fn written_later(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    server_sequence: u64,
) -> Result<bool, StorageError> {
    let targets = skriuw_domain::sync_write_targets(operation);
    if targets.is_empty() {
        return Ok(false);
    }
    let mut statement = transaction
        .prepare(
            "SELECT operation_json FROM sync_received_operations \
             WHERE server_sequence > ?1 AND outcome IN ('applied', 'local_echo', 'no_op')",
        )
        .map_err(backend)?;
    let later = statement
        .query_map([sql_sequence(server_sequence)?], |row| {
            row.get::<_, String>(0)
        })
        .map_err(backend)?;
    for json in later {
        let json = json.map_err(backend)?;
        let Ok(envelope) = serde_json::from_str::<WorkspaceOperationEnvelope>(&json) else {
            continue;
        };
        let overlaps = skriuw_domain::sync_write_targets(&envelope.operation)
            .iter()
            .any(|target| targets.contains(target));
        if overlaps {
            return Ok(true);
        }
    }
    Ok(false)
}

fn rewrite_received(
    transaction: &Transaction<'_>,
    operation_id: &str,
    outcome: &str,
    reason: Option<&str>,
    operation_json: &str,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "UPDATE sync_received_operations SET outcome = ?2, reason = ?3, detail = NULL, \
             operation_json = ?4 WHERE operation_id = ?1",
            params![operation_id, outcome, reason, operation_json],
        )
        .map_err(backend)?;
    Ok(())
}

/// Applies the deferred operations this build can now read, in server order,
/// with the rules they would have met on arrival. One that a later received
/// operation already overwrote is superseded, and one whose target is missing
/// behind an operation that is still unreadable keeps waiting.
pub(super) fn replay_deferred(
    transaction: &Transaction<'_>,
    active_device_id: &str,
    received_at: i64,
) -> Result<Vec<(WorkspaceOperation, RemoteSyncApplyOutcome)>, StorageError> {
    let mut replayed = Vec::new();
    let mut gap = false;
    for row in deferred_rows(transaction)? {
        let operation = &row.operation;
        let Some(envelope) = operation.payload.inline_operation() else {
            gap = true;
            continue;
        };
        let operation_json = serde_json::to_string(envelope).map_err(json_backend)?;
        let valid = operation.validate(skriuw_domain::WORKSPACE_SYNC_PROTOCOL_VERSION);
        if valid.is_err() {
            rewrite_received(
                transaction,
                &operation.operation_id,
                "superseded",
                Some(SyncConflictReason::DomainConflict.code()),
                &operation_json,
            )?;
            continue;
        }
        if written_later(transaction, &envelope.operation, operation.server_sequence)? {
            rewrite_received(
                transaction,
                &operation.operation_id,
                "superseded",
                Some(SyncConflictReason::ConcurrentFieldEdit.code()),
                &operation_json,
            )?;
            replayed.push((
                envelope.operation.clone(),
                RemoteSyncApplyOutcome::Superseded {
                    reason: SyncConflictReason::ConcurrentFieldEdit,
                },
            ));
            continue;
        }
        transaction
            .execute_batch("SAVEPOINT replay_deferred")
            .map_err(backend)?;
        transaction
            .execute(
                "DELETE FROM sync_received_operations WHERE operation_id = ?1",
                [&operation.operation_id],
            )
            .map_err(backend)?;
        let applied = apply_known_remote(
            transaction,
            operation,
            envelope,
            &operation_json,
            received_at,
            active_device_id,
            gap,
        );
        match applied {
            Ok(outcome) => {
                transaction
                    .execute_batch("RELEASE replay_deferred")
                    .map_err(backend)?;
                if !matches!(outcome, RemoteSyncApplyOutcome::Deferred) {
                    replayed.push((envelope.operation.clone(), outcome));
                }
            }
            Err(error @ StorageError::Busy(_)) => return Err(error),
            Err(error) => {
                transaction
                    .execute_batch("ROLLBACK TO replay_deferred; RELEASE replay_deferred")
                    .map_err(backend)?;
                let raw = serde_json::to_string(&row.raw).map_err(json_backend)?;
                rewrite_received(
                    transaction,
                    &operation.operation_id,
                    "superseded",
                    Some(SyncConflictReason::DomainConflict.code()),
                    &raw,
                )?;
                tracing_detail(transaction, &operation.operation_id, &error)?;
            }
        }
    }
    Ok(replayed)
}

fn tracing_detail(
    transaction: &Transaction<'_>,
    operation_id: &str,
    error: &StorageError,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "UPDATE sync_received_operations SET detail = ?2 WHERE operation_id = ?1",
            params![
                operation_id,
                error.diagnostic(DiagnosticContext::Sync).to_string()
            ],
        )
        .map_err(backend)?;
    Ok(())
}

/// A known operation whose target is missing while an operation this build
/// cannot read is waiting: the target may come out of the replay.
pub(super) fn defer_behind(
    transaction: &Transaction<'_>,
    operation: &ReplicatedWorkspaceOperation,
    operation_json: &str,
    received_at: i64,
) -> Result<(), StorageError> {
    insert_received_operation(
        transaction,
        operation,
        operation_json,
        ReceivedOutcome::Deferred {
            reason: DEFERRED_BEHIND,
        },
        received_at,
    )
}

pub(crate) fn has_deferred_operations(transaction: &Transaction<'_>) -> Result<bool, StorageError> {
    transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sync_received_operations WHERE outcome = 'deferred')",
            [],
            |row| row.get(0),
        )
        .map_err(backend)
}
