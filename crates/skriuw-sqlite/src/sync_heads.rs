use rusqlite::{Connection, Transaction, params};
use skriuw_domain::{
    SyncWriteTarget, WorkspaceOperation, WorkspaceOperationEnvelope, sync_write_targets,
};
use skriuw_storage::StorageError;

use crate::error::{backend, json_backend};
use crate::sync::{sql_sequence, unresolved_blocked_operations};

const BACKFILLED_KEY: &str = "sync_outbox_targets_backfilled";

pub(crate) fn record_outbox_targets(
    transaction: &Transaction<'_>,
    operation_id: &str,
    operation: &WorkspaceOperation,
) -> Result<(), StorageError> {
    for target in sync_write_targets(operation) {
        transaction
            .prepare_cached(
                "INSERT INTO sync_outbox_targets(\
                    operation_id, entity_kind, entity_id, scope_id, field_group\
                 ) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO NOTHING",
            )
            .map_err(backend)?
            .execute(params![
                operation_id,
                target.entity_kind,
                target.entity_id,
                target.scope_id,
                target.field_group
            ])
            .map_err(backend)?;
    }
    Ok(())
}

pub(crate) fn advance_entity_heads(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    server_sequence: u64,
) -> Result<(), StorageError> {
    for target in sync_write_targets(operation) {
        transaction
            .execute(
                "INSERT INTO sync_entity_heads(\
                    entity_kind, entity_id, scope_id, field_group, server_sequence\
                 ) VALUES (?1, ?2, ?3, ?4, ?5) \
                 ON CONFLICT(entity_kind, entity_id, scope_id, field_group) DO UPDATE SET \
                     server_sequence = MAX(server_sequence, excluded.server_sequence)",
                params![
                    target.entity_kind,
                    target.entity_id,
                    target.scope_id,
                    target.field_group,
                    sql_sequence(server_sequence)?
                ],
            )
            .map_err(backend)?;
    }
    Ok(())
}

pub(crate) fn prune_entity_heads(connection: &Connection, cursor: u64) -> Result<(), StorageError> {
    connection
        .execute(
            "DELETE FROM sync_entity_heads WHERE server_sequence <= ?1",
            [sql_sequence(cursor)?],
        )
        .map_err(backend)?;
    Ok(())
}

/// Whether a local write of the same field has no server sequence yet, or
/// one above the incoming sequence.
pub(crate) fn local_write_outranks(
    transaction: &Transaction<'_>,
    target: &SyncWriteTarget,
    server_sequence: u64,
) -> Result<bool, StorageError> {
    let recorded = transaction
        .query_row(
            "SELECT EXISTS(\
                SELECT 1 FROM sync_outbox_targets WHERE entity_kind = ?1 \
                AND entity_id = ?2 AND scope_id = ?3 AND field_group = ?4\
             ) OR EXISTS(\
                SELECT 1 FROM sync_entity_heads WHERE entity_kind = ?1 \
                AND entity_id = ?2 AND scope_id = ?3 AND field_group = ?4 \
                AND server_sequence > ?5\
             )",
            params![
                target.entity_kind,
                target.entity_id,
                target.scope_id,
                target.field_group,
                sql_sequence(server_sequence)?
            ],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if recorded {
        return Ok(true);
    }
    Ok(unresolved_blocked_operations(transaction)?
        .iter()
        .any(|operation| sync_write_targets(operation).contains(target)))
}

pub(crate) fn backfill_outbox_targets(transaction: &Transaction<'_>) -> Result<(), StorageError> {
    let backfilled = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM app_state WHERE key = ?1)",
            [BACKFILLED_KEY],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if backfilled {
        return Ok(());
    }
    let pending = read_operations(
        transaction,
        "SELECT operation_id, operation_json, 0 FROM sync_outbox ORDER BY client_sequence",
    )?;
    for (operation_id, operation, _) in pending {
        record_outbox_targets(transaction, &operation_id, &operation)?;
    }
    let unpulled = read_operations(
        transaction,
        "SELECT operation_id, operation_json, server_sequence FROM sync_received_operations \
         WHERE outcome = 'local_echo' AND server_sequence > \
             (SELECT observed_server_sequence FROM sync_connection WHERE singleton = 1)",
    )?;
    for (_, operation, server_sequence) in unpulled {
        advance_entity_heads(transaction, &operation, server_sequence)?;
    }
    transaction
        .execute(
            "INSERT INTO app_state(key, value_json) VALUES (?1, 'true') \
             ON CONFLICT(key) DO NOTHING",
            [BACKFILLED_KEY],
        )
        .map_err(backend)?;
    Ok(())
}

fn read_operations(
    transaction: &Transaction<'_>,
    query: &str,
) -> Result<Vec<(String, WorkspaceOperation, u64)>, StorageError> {
    let mut statement = transaction.prepare(query).map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, i64>(2)?,
            ))
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    rows.into_iter()
        .map(|(operation_id, json, sequence)| {
            let envelope: WorkspaceOperationEnvelope =
                serde_json::from_str(&json).map_err(json_backend)?;
            let sequence = u64::try_from(sequence).map_err(|error| {
                StorageError::Backend(format!("invalid sync sequence: {error}"))
            })?;
            Ok((operation_id, envelope.operation, sequence))
        })
        .collect()
}

/// Operations of this device that write the target and outrank the incoming
/// sequence, oldest first.
pub(crate) fn outranking_local_operations(
    transaction: &Transaction<'_>,
    target: &SyncWriteTarget,
    device_id: &str,
    server_sequence: u64,
) -> Result<Vec<WorkspaceOperation>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT operation_json FROM (\
                 SELECT operation_json, client_sequence FROM sync_received_operations \
                 WHERE outcome = 'local_echo' AND device_id = ?1 AND server_sequence > ?2 \
                 UNION ALL SELECT operation_json, client_sequence FROM sync_outbox\
             ) ORDER BY client_sequence",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map(params![device_id, sql_sequence(server_sequence)?], |row| {
            row.get::<_, String>(0)
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    let mut operations = rows
        .iter()
        .map(|json| {
            serde_json::from_str::<WorkspaceOperationEnvelope>(json)
                .map(|envelope| envelope.operation)
                .map_err(json_backend)
        })
        .collect::<Result<Vec<_>, _>>()?;
    operations.extend(unresolved_blocked_operations(transaction)?);
    operations.retain(|operation| sync_write_targets(operation).contains(target));
    Ok(operations)
}
