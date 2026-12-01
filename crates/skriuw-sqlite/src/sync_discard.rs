use std::collections::BTreeSet;

use rusqlite::{Transaction, params};
use skriuw_domain::{
    SyncWriteTarget, WorkspaceOperation, WorkspaceOperationEnvelope, created_field,
    secondary_write, sync_write_targets, task_record_half,
};
use skriuw_storage::StorageError;

use crate::error::{backend, json_backend};
use crate::sync::{apply_tolerating_refusal, reapply_outranking_secondary_writes, sql_sequence};
use crate::sync_heads::local_write_outranks;

struct ReceivedWrite {
    server_sequence: u64,
    operation: WorkspaceOperation,
}

/// Puts every field a discarded operation had written back to the value the
/// log ends with. A field without a row in the log keeps its local value.
pub(crate) fn restore_discarded_fields(
    transaction: &Transaction<'_>,
    discarded: &WorkspaceOperation,
    device_id: &str,
) -> Result<(), StorageError> {
    let mut queue = sync_write_targets(discarded);
    queue.retain(|target| target.entity_kind != "document" && target.field_group != "created");
    if queue.is_empty() {
        return Ok(());
    }
    let received = received_writes(transaction)?;
    let mut restored = BTreeSet::new();
    let mut next = 0;
    while let Some(target) = queue.get(next).cloned() {
        next += 1;
        if !restored.insert(target.clone())
            || local_write_outranks(transaction, &target, i64::MAX as u64)?
        {
            continue;
        }
        let Some((server_sequence, write)) = logged_value(&received, &target) else {
            continue;
        };
        if apply_tolerating_refusal(transaction, write.clone())?.is_none() {
            continue;
        }
        reapply_outranking_secondary_writes(transaction, &write, device_id, server_sequence)?;
        queue.extend(sync_write_targets(&write).into_iter().skip(1));
        mark_applied(transaction, server_sequence)?;
    }
    Ok(())
}

fn logged_value(
    received: &[ReceivedWrite],
    target: &SyncWriteTarget,
) -> Option<(u64, WorkspaceOperation)> {
    let written = received.iter().find_map(|row| {
        let targets = sync_write_targets(&row.operation);
        let position = targets.iter().position(|written| written == target)?;
        let write = if position == 0 {
            task_record_half(&row.operation, true).unwrap_or_else(|| row.operation.clone())
        } else {
            secondary_write(&row.operation, target.field_group)?
        };
        Some((row.server_sequence, write))
    });
    written.or_else(|| {
        received.iter().find_map(|row| {
            created_field(&row.operation, target).map(|write| (row.server_sequence, write))
        })
    })
}

fn received_writes(transaction: &Transaction<'_>) -> Result<Vec<ReceivedWrite>, StorageError> {
    let mut statement = transaction
        .prepare(
            "SELECT server_sequence, operation_json FROM sync_received_operations \
             WHERE outcome IN ('applied', 'no_op', 'local_echo') \
             OR (outcome = 'superseded' AND reason = 'concurrent_field_edit') \
             ORDER BY server_sequence DESC",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    rows.into_iter()
        .map(|(server_sequence, json)| {
            let envelope =
                serde_json::from_str::<WorkspaceOperationEnvelope>(&json).map_err(json_backend)?;
            Ok(ReceivedWrite {
                server_sequence: u64::try_from(server_sequence).unwrap_or_default(),
                operation: envelope.operation,
            })
        })
        .collect()
}

fn mark_applied(transaction: &Transaction<'_>, server_sequence: u64) -> Result<(), StorageError> {
    transaction
        .execute(
            "UPDATE sync_received_operations SET outcome = 'applied', reason = NULL, detail = NULL \
             WHERE server_sequence = ?1 AND outcome = 'superseded'",
            params![sql_sequence(server_sequence)?],
        )
        .map_err(backend)?;
    Ok(())
}
