use std::{
    collections::{BTreeSet, HashMap},
    fs,
    path::Path,
    sync::{Mutex, MutexGuard},
    time::Duration,
};

use rusqlite::{
    Connection, OpenFlags, OptionalExtension, Transaction, TransactionBehavior, backup::Backup,
    params,
};
use skriuw_domain::{
    CalendarConnection, CalendarEvent, CalendarEventDetail, CalendarRange, HistoryHeader,
    MirrorCalendar, MirrorEventRef, MirrorPage, NodeKind, NoteLockState, OperationAck,
    SEARCH_INDEX_VERSION, SearchHit, SearchIndexStatus, WorkspaceArchive, WorkspaceDelta,
    WorkspaceDocument, WorkspaceImage, WorkspaceOperation, WorkspaceOperationEnvelope,
    WorkspaceSnapshot,
};
use skriuw_storage::{
    ConfigureNoteLockRequest, Diagnostic, HistoryCache, HistoryMaterialization, HistoryProvenance,
    HistoryQueue, ImportSummary, IntegrityReport, NoteLockAccess, PendingHistoryRevision,
    ReplaceNoteLockSecretRequest, SearchIndexMaintenance, StorageError, WorkspaceMaintenance,
    WorkspaceStorage,
};

mod ai_history;
mod backup;
mod calendar;
mod calendar_mirror;
mod calendar_range;
mod error;
mod lock;
mod migration;
mod operations;
mod queries;
mod recovery;
mod sync;
mod sync_discard;
mod sync_heads;
mod sync_restore;

#[cfg(test)]
mod tests;

use crate::backup::{
    normalize_backup, prepare_new_target, strip_device_secrets, temporary_sibling, verify_database,
};
use crate::error::{backend, json_backend};
use crate::lock::LockSession;
use crate::migration::{
    MIGRATIONS, checksum, read_migrations, upgrade_legacy_ledger, validate_migration_list,
    verify_migration,
};
use crate::operations::{
    apply_submitted_operations, enqueue_history, fts_query, insert_fts, replace_references,
    require_changed, require_worker, validate_operations,
};
use crate::queries::{
    read_archive, read_documents_by_id, read_image_content_hashes, read_images, read_nodes_by_id,
    read_pane_layout, read_sidebar_expansion, read_snapshot, read_snapshot_json, write_pane_layout,
    write_sidebar_expansion,
};
use crate::sync::enqueue_sync_operations;

pub use operations::HISTORY_COALESCE_WINDOW_MS;
pub use recovery::{
    BackupRetentionPolicy, BackupRotationOutcome, RECOVERY_MANIFEST_VERSION, RecoveryArtifact,
    RecoveryManifest,
};

pub struct SqliteWorkspace {
    connection: Mutex<Connection>,
    recovery_gate: Mutex<()>,
    lock_session: LockSession,
}

impl SqliteWorkspace {
    pub fn open(path: impl AsRef<Path>) -> Result<Self, StorageError> {
        let mut connection = Connection::open(path).map_err(backend)?;
        Self::configure(&connection)?;
        Self::migrate(&mut connection)?;
        Self::replicate_legacy_database_views(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
            recovery_gate: Mutex::new(()),
            lock_session: LockSession::default(),
        })
    }

    pub fn open_in_memory() -> Result<Self, StorageError> {
        let mut connection = Connection::open_in_memory().map_err(backend)?;
        Self::configure(&connection)?;
        Self::migrate(&mut connection)?;
        Self::replicate_legacy_database_views(&mut connection)?;
        Ok(Self {
            connection: Mutex::new(connection),
            recovery_gate: Mutex::new(()),
            lock_session: LockSession::default(),
        })
    }

    pub fn quick_check(&self) -> Result<String, StorageError> {
        self.lock()?
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .map_err(backend)
    }

    pub fn verify_database_file(path: impl AsRef<Path>) -> Result<WorkspaceSnapshot, StorageError> {
        let connection = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(backend)?;
        verify_database(&connection)?;
        read_snapshot(&connection)
    }

    /// Image rows of a database file, read without verification. Use it only
    /// on a file that was verified earlier in the same flow.
    pub fn read_database_images(
        path: impl AsRef<Path>,
    ) -> Result<Vec<WorkspaceImage>, StorageError> {
        let connection = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(backend)?;
        read_images(&connection)
    }

    pub fn backup_to(&self, target: impl AsRef<Path>) -> Result<(), StorageError> {
        let target = target.as_ref();
        prepare_new_target(target)?;
        let temporary = temporary_sibling(target)?;
        let result = (|| {
            let mut destination = Connection::open(&temporary).map_err(backend)?;
            {
                let source = self.lock()?;
                let backup = Backup::new(&source, &mut destination).map_err(backend)?;
                backup
                    .run_to_completion(128, Duration::from_millis(2), None)
                    .map_err(backend)?;
            }
            strip_device_secrets(&destination)?;
            normalize_backup(&destination)?;
            verify_database(&destination)?;
            drop(destination);
            fs::rename(&temporary, target).map_err(backend)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }

    pub fn restore_backup_to(
        backup_path: impl AsRef<Path>,
        target: impl AsRef<Path>,
    ) -> Result<(), StorageError> {
        let backup_path = backup_path.as_ref();
        let target = target.as_ref();
        prepare_new_target(target)?;
        let source = Connection::open_with_flags(
            backup_path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(backend)?;
        verify_database(&source)?;
        let temporary = temporary_sibling(target)?;
        let result = (|| {
            let mut destination = Connection::open(&temporary).map_err(backend)?;
            {
                let backup = Backup::new(&source, &mut destination).map_err(backend)?;
                backup
                    .run_to_completion(128, Duration::from_millis(2), None)
                    .map_err(backend)?;
            }
            strip_device_secrets(&destination)?;
            sync_restore::mark_restored(&destination)?;
            normalize_backup(&destination)?;
            verify_database(&destination)?;
            drop(destination);
            fs::rename(&temporary, target).map_err(backend)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&temporary);
        }
        result
    }

    fn configure(connection: &Connection) -> Result<(), StorageError> {
        connection
            .busy_timeout(Duration::from_secs(5))
            .map_err(backend)?;
        connection
            .pragma_update(None, "foreign_keys", "ON")
            .map_err(backend)?;
        if !connection.is_autocommit() {
            return Err(StorageError::Backend(
                "database opened inside a transaction".into(),
            ));
        }
        connection
            .pragma_update(None, "journal_mode", "WAL")
            .map_err(backend)?;
        connection
            .pragma_update(None, "synchronous", "NORMAL")
            .map_err(backend)?;
        connection
            .pragma_update(None, "secure_delete", "ON")
            .map_err(backend)?;
        connection
            .pragma_update(None, "cache_size", -16_000)
            .map_err(backend)?;
        connection
            .pragma_update(None, "mmap_size", 268_435_456)
            .map_err(backend)?;
        connection.set_prepared_statement_cache_capacity(PREPARED_STATEMENT_CACHE_CAPACITY);
        Ok(())
    }

    fn migrate(connection: &mut Connection) -> Result<(), StorageError> {
        validate_migration_list()?;
        connection
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS schema_migrations (\
                     version INTEGER PRIMARY KEY,\
                     name TEXT NOT NULL,\
                     checksum TEXT NOT NULL,\
                     applied_at INTEGER NOT NULL\
                 ) STRICT;",
            )
            .map_err(backend)?;
        upgrade_legacy_ledger(connection)?;

        let applied = read_migrations(connection)?;
        for (version, record) in &applied {
            let Some(migration) = MIGRATIONS
                .iter()
                .find(|migration| migration.version == *version)
            else {
                return Err(StorageError::Backend(format!(
                    "database migration {version} is newer than this application"
                )));
            };
            verify_migration(migration, record)?;
        }

        for migration in MIGRATIONS {
            if applied.contains_key(&migration.version) {
                continue;
            }
            let transaction = connection
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .map_err(backend)?;
            if let Some(record) = read_migrations(&transaction)?.get(&migration.version) {
                verify_migration(migration, record)?;
                transaction.rollback().map_err(backend)?;
                continue;
            }
            transaction.execute_batch(migration.sql).map_err(backend)?;
            transaction
                .execute(
                    "INSERT INTO schema_migrations(version, name, checksum, applied_at) \
                     VALUES (?1, ?2, ?3, unixepoch('subsec') * 1000)",
                    params![migration.version, migration.name, checksum(migration.sql)],
                )
                .map_err(backend)?;
            transaction
                .pragma_update(None, "user_version", migration.version)
                .map_err(backend)?;
            transaction.commit().map_err(backend)?;
        }
        Ok(())
    }

    fn replicate_legacy_database_views(connection: &mut Connection) -> Result<(), StorageError> {
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        crate::sync_heads::backfill_outbox_targets(&transaction)?;
        crate::sync::replicate_legacy_database_views(&transaction)?;
        crate::calendar::build_references_once(&transaction)?;
        crate::operations::drop_dangling_task_links(&transaction)?;
        transaction.commit().map_err(backend)
    }

    fn lock(&self) -> Result<MutexGuard<'_, Connection>, StorageError> {
        self.connection
            .lock()
            .map_err(|_| StorageError::Backend("SQLite connection lock poisoned".into()))
    }
}

impl WorkspaceStorage for SqliteWorkspace {
    fn bootstrap(&self) -> Result<WorkspaceSnapshot, StorageError> {
        let connection = self.lock()?;
        read_snapshot(&connection)
    }

    fn referenced_image_hashes(&self) -> Result<BTreeSet<String>, StorageError> {
        let connection = self.lock()?;
        read_image_content_hashes(&connection)
    }

    fn bootstrap_json(&self) -> Result<String, StorageError> {
        let connection = self.lock()?;
        read_snapshot_json(&connection)
    }

    fn load_sidebar_expansion(&self) -> Result<Option<Vec<String>>, StorageError> {
        let connection = self.lock()?;
        read_sidebar_expansion(&connection)
    }

    fn save_sidebar_expansion(&self, folder_ids: &[String]) -> Result<(), StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        write_sidebar_expansion(&transaction, folder_ids)?;
        transaction.commit().map_err(backend)
    }

    fn load_pane_layout(&self) -> Result<Option<String>, StorageError> {
        let connection = self.lock()?;
        read_pane_layout(&connection)
    }

    fn save_pane_layout(&self, layout_json: &str) -> Result<(), StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        write_pane_layout(&transaction, layout_json)?;
        transaction.commit().map_err(backend)
    }

    fn apply_operations(
        &self,
        operations: &[WorkspaceOperationEnvelope],
    ) -> Result<OperationAck, StorageError> {
        validate_operations(operations)?;
        let key = self.lock_session.key()?;
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let (acknowledgement, applied) =
            apply_submitted_operations(&transaction, operations, key.as_ref())?;
        enqueue_sync_operations(&transaction, &applied)?;
        transaction.commit().map_err(backend)?;
        Ok(acknowledgement)
    }

    fn apply_operation_batches(
        &self,
        batches: &[Vec<WorkspaceOperationEnvelope>],
    ) -> Result<Vec<Result<OperationAck, StorageError>>, StorageError> {
        let key = self.lock_session.key()?;
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let mut results = Vec::with_capacity(batches.len());
        for operations in batches {
            if let Err(error) = validate_operations(operations) {
                results.push(Err(error));
                continue;
            }
            transaction
                .execute_batch("SAVEPOINT operation_batch")
                .map_err(backend)?;
            match apply_submitted_operations(&transaction, operations, key.as_ref()) {
                Ok((acknowledgement, applied)) => {
                    if let Err(error) = enqueue_sync_operations(&transaction, &applied) {
                        transaction
                            .execute_batch("ROLLBACK TO operation_batch; RELEASE operation_batch")
                            .map_err(backend)?;
                        results.push(Err(error));
                        continue;
                    }
                    transaction
                        .execute_batch("RELEASE operation_batch")
                        .map_err(backend)?;
                    results.push(Ok(acknowledgement));
                }
                Err(error) => {
                    transaction
                        .execute_batch("ROLLBACK TO operation_batch; RELEASE operation_batch")
                        .map_err(backend)?;
                    results.push(Err(error));
                }
            }
        }
        transaction.commit().map_err(backend)?;
        Ok(results)
    }

    fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, StorageError> {
        self.search_filtered(query, limit, None)
    }

    fn search_filtered(
        &self,
        query: &str,
        limit: usize,
        note_ids: Option<&[String]>,
    ) -> Result<Vec<SearchHit>, StorageError> {
        if query.len() > 16_384
            || limit > 100_000
            || note_ids.is_some_and(|ids| {
                ids.len() > 100_000 || ids.iter().any(|id| id.is_empty() || id.len() > 256)
            })
        {
            return Err(StorageError::InvalidOperation(
                "Search request exceeds limits".into(),
            ));
        }
        let filter = note_ids
            .map(serde_json::to_string)
            .transpose()
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        let query = fts_query(query);
        if query.is_empty() || limit == 0 {
            return Ok(Vec::new());
        }

        let connection = self.lock()?;
        let mut statement = connection
            .prepare_cached(
                "WITH RECURSIVE trashed(id) AS (\
                     SELECT id FROM workspace_nodes WHERE deleted_at IS NOT NULL \
                     UNION \
                     SELECT child.id FROM workspace_nodes child \
                     JOIN trashed ON child.parent_id = trashed.id\
                 ), \
                 ranked AS (\
                     SELECT documents_fts.rowid AS doc_rowid, \
                            bm25(documents_fts, 0.0, 8.0, 1.0) AS score \
                     FROM documents_fts \
                     JOIN workspace_nodes ON workspace_nodes.id = documents_fts.note_id \
                     WHERE documents_fts MATCH ?1 \
                     AND (?3 IS NULL OR documents_fts.note_id IN (SELECT value FROM json_each(?3))) \
                     AND documents_fts.note_id NOT IN (SELECT id FROM trashed) \
                     ORDER BY score, doc_rowid \
                     LIMIT ?2\
                 ) \
                 SELECT documents_fts.note_id, documents_fts.title, \
                 snippet(documents_fts, 2, '<mark>', '</mark>', '…', 24), \
                 ranked.score \
                 FROM ranked \
                 JOIN documents_fts ON documents_fts.rowid = ranked.doc_rowid \
                 WHERE documents_fts MATCH ?1 \
                 ORDER BY ranked.score, ranked.doc_rowid",
            )
            .map_err(backend)?;
        let rows = statement
            .query_map(params![query, limit as i64, filter], |row| {
                Ok(SearchHit {
                    note_id: row.get(0)?,
                    title: row.get(1)?,
                    snippet: row.get(2)?,
                    score: row.get(3)?,
                })
            })
            .map_err(backend)?;

        rows.collect::<Result<Vec<_>, _>>().map_err(backend)
    }

    fn read_workspace_delta(&self, ids: &[String]) -> Result<WorkspaceDelta, StorageError> {
        let connection = self.lock()?;
        Ok(WorkspaceDelta {
            documents: read_documents_by_id(&connection, ids)?,
            nodes: read_nodes_by_id(&connection, ids)?,
        })
    }

    fn read_calendar_range(
        &self,
        from: &str,
        to: &str,
        zone: &str,
    ) -> Result<CalendarRange, StorageError> {
        let connection = self.lock()?;
        calendar_range::read_calendar_range(&connection, from, to, zone)
    }

    fn read_calendar_event(
        &self,
        event_id: &str,
    ) -> Result<Option<CalendarEventDetail>, StorageError> {
        let connection = self.lock()?;
        calendar_range::read_calendar_event(&connection, event_id)
    }

    fn calendar_connections(&self) -> Result<Vec<CalendarConnection>, StorageError> {
        let connection = self.lock()?;
        calendar_mirror::calendar_connections(&connection)
    }

    fn save_calendar_connection(&self, account: &CalendarConnection) -> Result<(), StorageError> {
        let connection = self.lock()?;
        calendar_mirror::save_calendar_connection(&connection, account)
    }

    fn delete_calendar_connection(&self, id: &str) -> Result<(), StorageError> {
        let connection = self.lock()?;
        calendar_mirror::delete_calendar_connection(&connection, id)
    }

    fn mirror_calendars(&self, connection_id: &str) -> Result<Vec<MirrorCalendar>, StorageError> {
        let connection = self.lock()?;
        calendar_mirror::mirror_calendars(&connection, connection_id)
    }

    fn replace_mirror_calendars(
        &self,
        connection_id: &str,
        calendars: &[MirrorCalendar],
        now: i64,
    ) -> Result<(), StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        calendar_mirror::replace_mirror_calendars(&transaction, connection_id, calendars, now)?;
        transaction.commit().map_err(backend)
    }

    fn apply_mirror_page(&self, page: &MirrorPage) -> Result<(), StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        calendar_mirror::apply_mirror_page(&transaction, page)?;
        transaction.commit().map_err(backend)
    }

    fn mirror_event_ref(&self, event_id: &str) -> Result<Option<MirrorEventRef>, StorageError> {
        let connection = self.lock()?;
        calendar_mirror::mirror_event_ref(&connection, event_id)
    }

    fn calendar_events(&self, calendar_id: &str) -> Result<Vec<CalendarEvent>, StorageError> {
        let connection = self.lock()?;
        calendar_range::calendar_events(&connection, calendar_id)
    }
}

/// A single save runs about twenty distinct cached statements; rusqlite's
/// default of 16 would evict them on every save.
const PREPARED_STATEMENT_CACHE_CAPACITY: usize = 128;

/// `app_state` key holding the [`SEARCH_INDEX_VERSION`] the stored full-text
/// projection was written with.
const SEARCH_INDEX_VERSION_KEY: &str = "search_index_version";

/// First [`SEARCH_INDEX_VERSION`] whose rows carry the rowid of their
/// `documents` row. `note_id` is an unindexed FTS5 column, so finding a row by
/// it scans the whole index; an index built at this version or later is
/// written and replaced by rowid instead. Older indexes keep the `note_id`
/// path until the idle rebuild realigns them, because their rowids were
/// assigned by FTS5 and can collide with a document's.
const FTS_ROWID_KEYED_SINCE: u32 = 4;

pub(crate) fn fts_keyed_by_document_rowid(connection: &Connection) -> Result<bool, StorageError> {
    Ok(read_search_index_version(connection)? >= FTS_ROWID_KEYED_SINCE)
}

fn read_search_index_version(connection: &Connection) -> Result<u32, StorageError> {
    let stored = connection
        .prepare_cached("SELECT value_json FROM app_state WHERE key = ?1")
        .map_err(backend)?
        .query_row([SEARCH_INDEX_VERSION_KEY], |row| row.get::<_, String>(0))
        .optional()
        .map_err(backend)?;
    Ok(stored
        .and_then(|raw| serde_json::from_str::<u32>(&raw).ok())
        .unwrap_or_default())
}

pub(crate) fn write_search_index_version(
    transaction: &Transaction<'_>,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "INSERT INTO app_state(key, value_json) VALUES (?1, ?2) \
             ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
            params![SEARCH_INDEX_VERSION_KEY, SEARCH_INDEX_VERSION.to_string()],
        )
        .map_err(backend)?;
    Ok(())
}

fn read_search_index_status(connection: &Connection) -> Result<SearchIndexStatus, StorageError> {
    let index_version = read_search_index_version(connection)?;
    let indexed_notes = connection
        .query_row("SELECT count(*) FROM documents_fts", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(backend)? as u32;
    let note_count = connection
        .query_row("SELECT count(*) FROM documents", [], |row| {
            row.get::<_, i64>(0)
        })
        .map_err(backend)? as u32;
    let misaligned_rows = if index_version >= FTS_ROWID_KEYED_SINCE {
        connection
            .query_row(
                "SELECT count(*) FROM documents_fts \
                 LEFT JOIN documents ON documents.rowid = documents_fts.rowid \
                 WHERE documents.note_id IS NOT documents_fts.note_id",
                [],
                |row| row.get::<_, i64>(0),
            )
            .map_err(backend)?
    } else {
        0
    };
    Ok(SearchIndexStatus {
        index_version,
        current_version: SEARCH_INDEX_VERSION,
        indexed_notes,
        note_count,
        needs_rebuild: index_version != SEARCH_INDEX_VERSION
            || indexed_notes != note_count
            || misaligned_rows > 0,
    })
}

impl SearchIndexMaintenance for SqliteWorkspace {
    fn search_index_status(&self) -> Result<SearchIndexStatus, StorageError> {
        let connection = self.lock()?;
        read_search_index_status(&connection)
    }

    fn rebuild_search_index(&self) -> Result<SearchIndexStatus, StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let documents = {
            let mut statement = transaction
                .prepare(
                    "SELECT documents.note_id, workspace_nodes.title, documents.markdown \
                     FROM documents \
                     JOIN workspace_nodes ON workspace_nodes.id = documents.note_id",
                )
                .map_err(backend)?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, String>(2)?,
                    ))
                })
                .map_err(backend)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(backend)?
        };
        transaction
            .execute("DELETE FROM documents_fts", [])
            .map_err(backend)?;
        for (note_id, title, markdown) in &documents {
            insert_fts(&transaction, note_id, title, markdown)?;
        }
        write_search_index_version(&transaction)?;
        transaction.commit().map_err(backend)?;
        read_search_index_status(&connection)
    }
}

impl WorkspaceMaintenance for SqliteWorkspace {
    fn export_archive(&self, exported_at: i64) -> Result<WorkspaceArchive, StorageError> {
        let connection = self.lock()?;
        let archive = read_archive(&connection, exported_at)?;
        archive
            .validate()
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        Ok(archive)
    }

    fn export_checkpoint_archive(
        &self,
        exported_at: i64,
    ) -> Result<WorkspaceArchive, StorageError> {
        let connection = self.lock()?;
        let archive = crate::queries::read_checkpoint_archive(&connection, exported_at)?;
        archive
            .validate()
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        Ok(archive)
    }

    fn replace_from_archive(
        &self,
        archive: &WorkspaceArchive,
    ) -> Result<ImportSummary, StorageError> {
        archive
            .validate()
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let sync_connected = transaction
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sync_connection \
                 WHERE singleton = 1 AND disconnected_at IS NULL)",
                [],
                |row| row.get::<_, bool>(0),
            )
            .map_err(backend)?;
        if sync_connected {
            return Err(StorageError::InvalidOperation(
                "disconnect sync before replacing the workspace archive".into(),
            ));
        }
        let summary = replace_workspace_in_transaction(&transaction, archive, false)?;
        transaction.commit().map_err(backend)?;
        Ok(summary)
    }

    fn integrity_check(&self) -> Result<IntegrityReport, StorageError> {
        let mut issues = {
            let connection = self.lock()?;
            let results = {
                let mut statement = connection
                    .prepare("PRAGMA integrity_check")
                    .map_err(backend)?;
                statement
                    .query_map([], |row| row.get::<_, String>(0))
                    .map_err(backend)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(backend)?
            };
            let violations = {
                let mut statement = connection
                    .prepare("PRAGMA foreign_key_check")
                    .map_err(backend)?;
                statement
                    .query_map([], |row| {
                        Ok(format!(
                            "foreign key violation in {} row {} referencing {}",
                            row.get::<_, String>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, String>(2)?
                        ))
                    })
                    .map_err(backend)?
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(backend)?
            };
            let mut issues = results
                .into_iter()
                .filter(|result| result != "ok")
                .collect::<Vec<_>>();
            issues.extend(violations);
            issues
        };
        if let Err(error) = WorkspaceArchive::current(self.bootstrap()?, 0).validate() {
            issues.push(error.to_string());
        }
        Ok(IntegrityReport {
            healthy: issues.is_empty(),
            issues,
        })
    }
}

/// Claim predicate over `?1`, the lease expiry cutoff, and `?2`, the current time.
const CLAIMABLE_HISTORY: &str =
    "next_attempt_at <= ?2 AND (claimed_at IS NULL OR claimed_at <= ?1)";

/// Outbox rows whose note and every ancestor are outside the trash. Rows of a
/// trashed subtree wait for restore or purge instead of being materialized.
const LIVE_HISTORY_NOTE: &str = "NOT EXISTS (\
     WITH RECURSIVE ancestors(id, parent_id, deleted_at) AS (\
         SELECT id, parent_id, deleted_at FROM workspace_nodes \
         WHERE id = history_outbox.note_id \
         UNION ALL \
         SELECT parent.id, parent.parent_id, parent.deleted_at \
         FROM workspace_nodes parent \
         JOIN ancestors ON parent.id = ancestors.parent_id\
     ) \
     SELECT 1 FROM ancestors WHERE deleted_at IS NOT NULL\
 )";

impl SqliteWorkspace {
    /// The earliest time at which a history row becomes claimable under
    /// `lease_ms`, read without taking the write lock. `None` means the outbox
    /// holds no row outside the trash. The time may already have passed.
    pub fn next_history_claim_at(&self, lease_ms: i64) -> Result<Option<i64>, StorageError> {
        let connection = self.lock()?;
        connection
            .query_row(
                &format!(
                    "SELECT MIN(MAX(next_attempt_at, COALESCE(claimed_at + ?1, next_attempt_at))) \
                     FROM history_outbox WHERE {LIVE_HISTORY_NOTE}"
                ),
                [lease_ms],
                |row| row.get::<_, Option<i64>>(0),
            )
            .map_err(backend)
    }
}

impl HistoryQueue for SqliteWorkspace {
    fn claim_history_revision(
        &self,
        worker_id: &str,
        now_ms: i64,
        lease_ms: i64,
    ) -> Result<Option<PendingHistoryRevision>, StorageError> {
        require_worker(worker_id)?;
        if now_ms < 0 || lease_ms <= 0 {
            return Err(StorageError::InvalidOperation(
                "history lease requires non-negative time and positive duration".into(),
            ));
        }
        let lease_expired_before = now_ms.saturating_sub(lease_ms);
        let mut connection = self.lock()?;
        let claimable = connection
            .query_row(
                &format!(
                    "SELECT EXISTS (SELECT 1 FROM history_outbox WHERE {CLAIMABLE_HISTORY} AND {LIVE_HISTORY_NOTE})"
                ),
                params![lease_expired_before, now_ms],
                |row| row.get::<_, bool>(0),
            )
            .map_err(backend)?;
        if !claimable {
            return Ok(None);
        }
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let item = transaction
            .query_row(
                &format!(
                    "SELECT id, note_id, revision, markdown, created_at, attempts, provenance \
                     FROM history_outbox WHERE {CLAIMABLE_HISTORY} AND {LIVE_HISTORY_NOTE} \
                     ORDER BY created_at, id LIMIT 1"
                ),
                params![lease_expired_before, now_ms],
                |row| {
                    let provenance = row.get::<_, String>(6)?;
                    let provenance = HistoryProvenance::parse(&provenance).ok_or_else(|| {
                        rusqlite::Error::FromSqlConversionFailure(
                            6,
                            rusqlite::types::Type::Text,
                            format!("unknown history provenance {provenance}").into(),
                        )
                    })?;
                    Ok(PendingHistoryRevision {
                        id: row.get(0)?,
                        note_id: row.get(1)?,
                        revision: row.get(2)?,
                        markdown: row.get(3)?,
                        created_at: row.get(4)?,
                        attempts: row.get::<_, i64>(5)? + 1,
                        provenance,
                    })
                },
            )
            .optional()
            .map_err(backend)?;
        let Some(item) = item else {
            transaction.commit().map_err(backend)?;
            return Ok(None);
        };
        let changed = transaction
            .execute(
                "UPDATE history_outbox \
                 SET claimed_by = ?2, claimed_at = ?3, attempts = attempts + 1, last_error = NULL \
                 WHERE id = ?1",
                params![item.id, worker_id, now_ms],
            )
            .map_err(backend)?;
        require_changed(changed, &item.id)?;
        transaction.commit().map_err(backend)?;
        Ok(Some(item))
    }

    fn complete_history_revision(
        &self,
        worker_id: &str,
        item_id: &str,
        materialization: &HistoryMaterialization,
    ) -> Result<(), StorageError> {
        require_worker(worker_id)?;
        if materialization.version_id.trim().is_empty() {
            return Err(StorageError::InvalidOperation(
                "history version id cannot be empty".into(),
            ));
        }
        if materialization.additions < 0
            || materialization.deletions < 0
            || materialization.word_count.is_some_and(|count| count < 0)
        {
            return Err(StorageError::InvalidOperation(
                "history diff counts cannot be negative".into(),
            ));
        }
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        let item = transaction
            .query_row(
                "SELECT note_id, created_at FROM history_outbox \
                 WHERE id = ?1 AND claimed_by = ?2",
                params![item_id, worker_id],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)),
            )
            .optional()
            .map_err(backend)?
            .ok_or_else(|| StorageError::NotFound(item_id.into()))?;
        transaction
            .execute(
                "INSERT INTO history_cache(\
                     note_id, version_id, created_at, summary, additions, deletions, word_count\
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) \
                 ON CONFLICT(note_id, version_id) DO UPDATE SET \
                     created_at = excluded.created_at, summary = excluded.summary, \
                     additions = excluded.additions, deletions = excluded.deletions, \
                     word_count = excluded.word_count",
                params![
                    item.0,
                    materialization.version_id,
                    item.1,
                    materialization.summary,
                    materialization.additions,
                    materialization.deletions,
                    materialization.word_count
                ],
            )
            .map_err(backend)?;
        let changed = transaction
            .execute(
                "DELETE FROM history_outbox WHERE id = ?1 AND claimed_by = ?2",
                params![item_id, worker_id],
            )
            .map_err(backend)?;
        require_changed(changed, item_id)?;
        transaction.commit().map_err(backend)
    }

    fn release_history_revision(
        &self,
        worker_id: &str,
        item_id: &str,
        retry_at_ms: i64,
        diagnostic: &Diagnostic,
    ) -> Result<(), StorageError> {
        require_worker(worker_id)?;
        if retry_at_ms < 0 {
            return Err(StorageError::InvalidOperation(
                "history retry time must be non-negative".into(),
            ));
        }
        let connection = self.lock()?;
        let diagnostic = diagnostic.to_string();
        let changed = connection
            .execute(
                "UPDATE history_outbox \
                 SET claimed_by = NULL, claimed_at = NULL, last_error = ?3, next_attempt_at = ?4 \
                 WHERE id = ?1 AND claimed_by = ?2",
                params![item_id, worker_id, diagnostic, retry_at_ms],
            )
            .map_err(backend)?;
        require_changed(changed, item_id)
    }
}

impl HistoryCache for SqliteWorkspace {
    fn replace_history_headers(&self, headers: &[HistoryHeader]) -> Result<usize, StorageError> {
        let mut connection = self.lock()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(backend)?;
        transaction
            .execute("DELETE FROM history_cache", [])
            .map_err(backend)?;
        let mut inserted = 0;
        for header in headers {
            if header.note_id.trim().is_empty()
                || header.version_id.trim().is_empty()
                || header.created_at < 0
                || header.additions.is_some_and(|count| count < 0)
                || header.deletions.is_some_and(|count| count < 0)
                || header.word_count.is_some_and(|count| count < 0)
            {
                return Err(StorageError::InvalidOperation(
                    "invalid history cache header".into(),
                ));
            }
            inserted += transaction
                .execute(
                    "INSERT INTO history_cache(\
                         note_id, version_id, created_at, summary, additions, deletions, word_count\
                     ) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 \
                     WHERE EXISTS(SELECT 1 FROM workspace_nodes WHERE id = ?1) \
                     ON CONFLICT(note_id, version_id) DO UPDATE SET \
                         created_at = excluded.created_at, summary = excluded.summary, \
                         additions = excluded.additions, deletions = excluded.deletions, \
                         word_count = excluded.word_count",
                    params![
                        header.note_id,
                        header.version_id,
                        header.created_at,
                        header.summary,
                        header.additions,
                        header.deletions,
                        header.word_count
                    ],
                )
                .map_err(backend)?;
        }
        transaction.commit().map_err(backend)?;
        Ok(inserted)
    }
}

/// Replace every canonical table from a validated archive inside the caller's
/// transaction. Operational sync state is cleared with it; when
/// `preserve_sync_connection` is set the connection row, tombstones, and
/// blocked rows survive because the caller is rebuilding a linked device from
/// a checkpoint rather than importing a portable archive.
pub(crate) fn replace_workspace_in_transaction(
    transaction: &Transaction<'_>,
    archive: &WorkspaceArchive,
    preserve_sync_connection: bool,
) -> Result<ImportSummary, StorageError> {
    let usage = if preserve_sync_connection {
        skriuw_domain::ArchiveUse::Checkpoint
    } else {
        skriuw_domain::ArchiveUse::Portable
    };
    archive
        .validate_for(usage)
        .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
    let note_projection = archive
        .nodes
        .iter()
        .filter(|node| node.kind == NodeKind::Note)
        .map(|node| (node.id.as_str(), (node.title.as_str(), node.updated_at)))
        .collect::<HashMap<_, _>>();
    transaction
        .execute_batch(
            "DELETE FROM history_outbox;\
             DELETE FROM sync_outbox;\
             DELETE FROM sync_received_operations;\
             DELETE FROM sync_document_heads;\
             DELETE FROM sync_entity_heads;\
             DELETE FROM sync_dangling_references;\
             DELETE FROM history_cache;\
             DELETE FROM documents_fts;\
             DELETE FROM documents;\
             DELETE FROM document_references;\
             DELETE FROM calendar_references;\
             DELETE FROM note_images;\
             DELETE FROM media_metadata;\
             DELETE FROM note_properties;\
             DELETE FROM note_property_templates;\
             DELETE FROM note_annotation_comments;\
             DELETE FROM note_annotations;\
             DELETE FROM workspace_prompts;\
             DELETE FROM workspace_tasks;\
             DELETE FROM workspace_tags;\
             DELETE FROM workspace_people;\
             DELETE FROM workspace_nodes;\
             DELETE FROM app_state;\
             DELETE FROM note_lock;",
        )
        .map_err(backend)?;
    if let Some(note_lock) = &archive.note_lock {
        lock::write_lock_config(transaction, note_lock)?;
    }
    transaction
        .execute(
            "DELETE FROM calendars WHERE held = 0 OR ?1 = 0",
            [preserve_sync_connection],
        )
        .map_err(backend)?;
    transaction
        .execute(
            "DELETE FROM calendar_events WHERE held = 0 OR ?1 = 0",
            [preserve_sync_connection],
        )
        .map_err(backend)?;
    if !preserve_sync_connection {
        transaction
            .execute_batch(
                "DELETE FROM sync_connection;\
                 DELETE FROM sync_blocked_operations;\
                 DELETE FROM sync_tombstones;",
            )
            .map_err(backend)?;
    }
    for node in &archive.nodes {
        transaction
            .execute(
                "INSERT INTO workspace_nodes \
                 (id, kind, parent_id, rank, title, icon, cover_image_id, cover_full_width, \
                  cover_position_x, cover_position_y, cover_zoom, created_at, updated_at, deleted_at, \
                 pinned_at, cover_gradient, locked_at) \
                 VALUES (?1, ?2, NULL, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                params![
                    node.id,
                    match node.kind {
                        NodeKind::Note => "note",
                        NodeKind::Folder => "folder",
                    },
                    node.rank,
                    node.title,
                    node.icon,
                    node.cover_image_id,
                    node.cover_full_width,
                    node.cover_position_x,
                    node.cover_position_y,
                    node.cover_zoom,
                    node.created_at,
                    node.updated_at,
                    node.deleted_at,
                    node.pinned_at,
                    node.cover_gradient,
                    node.locked_at
                ],
            )
            .map_err(backend)?;
    }
    for node in archive.nodes.iter().filter(|node| node.parent_id.is_some()) {
        transaction
            .execute(
                "UPDATE workspace_nodes SET parent_id = ?2 WHERE id = ?1",
                params![node.id, node.parent_id],
            )
            .map_err(backend)?;
    }

    for document in &archive.documents {
        let sealed_body = document
            .sealed
            .as_ref()
            .map(|sealed| skriuw_crypto::decode_base64(&sealed.ciphertext))
            .transpose()
            .map_err(|error| StorageError::InvalidOperation(error.to_string()))?;
        transaction
            .execute(
                "INSERT INTO documents \
                 (note_id, document_json, markdown, revision, word_count, \
                  sealed_body, sealed_nonce, sealed_key_id) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    document.note_id,
                    document.document_json.to_string(),
                    document.markdown,
                    document.revision,
                    document.word_count,
                    sealed_body,
                    document.sealed.as_ref().map(|sealed| sealed.nonce.as_str()),
                    document
                        .sealed
                        .as_ref()
                        .map(|sealed| sealed.key_id.as_str()),
                ],
            )
            .map_err(backend)?;
        let (title, updated_at) = note_projection
            .get(document.note_id.as_str())
            .copied()
            .ok_or_else(|| StorageError::NotFound(document.note_id.clone()))?;
        if document.sealed.is_some() {
            continue;
        }
        insert_fts(transaction, &document.note_id, title, &document.markdown)?;
        enqueue_history(
            transaction,
            &document.note_id,
            document.revision,
            &document.markdown,
            updated_at,
            HistoryProvenance::Local,
        )?;
    }

    for tag in &archive.tags {
        transaction
            .execute(
                "INSERT INTO workspace_tags (id, name, color, created_at, updated_at, created_in) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    tag.id,
                    tag.name,
                    tag.color,
                    tag.created_at,
                    tag.updated_at,
                    tag.created_in
                ],
            )
            .map_err(backend)?;
    }
    for person in &archive.people {
        transaction.execute("INSERT INTO workspace_people (id, name, initials, color, note, created_at, updated_at, created_in) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)", params![person.id, person.name, person.initials, person.color, person.note, person.created_at, person.updated_at, person.created_in]).map_err(backend)?;
    }
    for property in &archive.properties {
        transaction
            .execute(
                "INSERT INTO note_properties \
                 (note_id, id, name, value_json, options_json, position) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    property.note_id,
                    property.field.id,
                    property.field.name,
                    serde_json::to_string(&property.field.value).map_err(json_backend)?,
                    serde_json::to_string(&property.field.options).map_err(json_backend)?,
                    property.field.position
                ],
            )
            .map_err(backend)?;
    }
    for template in &archive.property_templates {
        transaction
            .execute(
                "INSERT INTO note_property_templates (id, name, position) \
                 VALUES (?1, ?2, ?3)",
                params![template.id, template.name, template.position],
            )
            .map_err(backend)?;
        for field in &template.properties {
            transaction
                .execute(
                    "INSERT INTO note_property_template_fields \
                     (template_id, id, name, value_json, options_json, position) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        template.id,
                        field.id,
                        field.name,
                        serde_json::to_string(&field.value).map_err(json_backend)?,
                        serde_json::to_string(&field.options).map_err(json_backend)?,
                        field.position
                    ],
                )
                .map_err(backend)?;
        }
    }
    for task in &archive.tasks {
        transaction
            .execute(
                "INSERT INTO workspace_tasks \
                 (id, title, status, priority, due_date, description, tag_ids_json, \
                  assignee_ids_json, source_note_id, source_block_id, detached_at, \
                  created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                params![
                    task.id,
                    task.title,
                    task.status.as_str(),
                    task.priority.as_str(),
                    task.due_date,
                    task.description,
                    serde_json::to_string(&task.tag_ids).map_err(json_backend)?,
                    serde_json::to_string(&task.assignee_ids).map_err(json_backend)?,
                    task.source.as_ref().map(|source| &source.note_id),
                    task.source.as_ref().map(|source| &source.block_id),
                    task.detached_at,
                    task.created_at,
                    task.updated_at
                ],
            )
            .map_err(backend)?;
    }
    for annotation in &archive.annotations {
        transaction
            .execute(
                "INSERT INTO note_annotations \
                 (id, note_id, status, anchor_text, created_at, resolved_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    annotation.id,
                    annotation.note_id,
                    annotation.status.as_str(),
                    annotation.anchor_text,
                    annotation.created_at,
                    annotation.resolved_at
                ],
            )
            .map_err(backend)?;
        for comment in &annotation.comments {
            transaction
                .execute(
                    "INSERT INTO note_annotation_comments \
                     (id, annotation_id, body_markdown, author_id, created_at, updated_at) \
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![
                        comment.id,
                        annotation.id,
                        comment.body_markdown,
                        comment.author_id,
                        comment.created_at,
                        comment.updated_at
                    ],
                )
                .map_err(backend)?;
        }
    }
    if let Some(calendar) = &archive.calendar {
        crate::calendar::import_calendar_archive(transaction, calendar, !preserve_sync_connection)?;
    }
    for prompt in &archive.prompts {
        transaction
            .execute(
                "INSERT INTO workspace_prompts \
                 (id, name, system_prompt, input_shape, temperature_millis, \
                  max_output_bytes, built_in_id, created_at, updated_at) \
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    prompt.id,
                    prompt.name,
                    prompt.system_prompt,
                    prompt.input_shape.as_str(),
                    prompt.parameters.temperature_millis,
                    prompt.parameters.max_output_bytes,
                    prompt.built_in_id,
                    prompt.created_at,
                    prompt.updated_at
                ],
            )
            .map_err(backend)?;
    }
    for document in &archive.documents {
        replace_references(
            transaction,
            &document.note_id,
            &document.document_json,
            HistoryProvenance::Local,
        )?;
    }

    transaction
        .execute(
            "INSERT INTO app_state(key, value_json) VALUES ('settings', ?1)",
            [serde_json::to_string(&archive.settings).map_err(json_backend)?],
        )
        .map_err(backend)?;
    if let Some(active_note_id) = &archive.active_note_id {
        transaction
            .execute(
                "INSERT INTO app_state(key, value_json) VALUES ('active_note_id', ?1)",
                [serde_json::to_string(&Some(active_note_id)).map_err(json_backend)?],
            )
            .map_err(backend)?;
    }

    write_search_index_version(transaction)?;

    Ok(ImportSummary {
        nodes: archive.nodes.len(),
        documents: archive.documents.len(),
        history_items: archive.documents.len(),
    })
}

impl NoteLockAccess for SqliteWorkspace {
    fn note_lock_state(&self, now_ms: i64) -> Result<NoteLockState, StorageError> {
        let unlocked = self.lock_session.key()?.is_some();
        let connection = self.lock()?;
        lock::lock_state(&connection, unlocked, now_ms)
    }

    fn configure_note_lock(
        &self,
        request: ConfigureNoteLockRequest,
        now_ms: i64,
    ) -> Result<String, StorageError> {
        {
            let connection = self.lock()?;
            if lock::read_lock(&connection)?.is_some() {
                return Err(StorageError::AlreadyExists(
                    "a note lock is already set up for this workspace".into(),
                ));
            }
        }
        let (config, key, recovery_code) = lock::configure(&request, now_ms)?;
        self.apply_operations(&[WorkspaceOperationEnvelope::v1(
            WorkspaceOperation::ConfigureNoteLock {
                lock: config,
                at: now_ms,
            },
        )])?;
        self.lock_session.set(Some(key))?;
        Ok(recovery_code)
    }

    fn unlock_note_lock(&self, secret: &str, now_ms: i64) -> Result<NoteLockState, StorageError> {
        let stored = {
            let connection = self.lock()?;
            lock::read_lock(&connection)?.ok_or_else(|| {
                StorageError::InvalidOperation("no note lock is set up for this workspace".into())
            })?
        };
        if let Some(next_attempt_at) = stored.next_attempt_at
            && next_attempt_at > now_ms
        {
            return Err(lock::throttle_error(next_attempt_at, now_ms));
        }
        let opened = lock::try_unlock(&stored, secret)?;
        let connection = self.lock()?;
        match lock::record_unlock_attempt(&connection, opened, now_ms)? {
            lock::UnlockOutcome::Opened(key) => {
                drop(connection);
                self.lock_session.set(Some(key))?;
                let connection = self.lock()?;
                lock::lock_state(&connection, true, now_ms)
            }
            lock::UnlockOutcome::Refused { next_attempt_at } => Err(lock::wrong_secret_error(
                stored.config.kind,
                next_attempt_at,
                now_ms,
            )),
        }
    }

    fn recover_note_lock(
        &self,
        recovery_code: &str,
        request: ReplaceNoteLockSecretRequest,
        now_ms: i64,
    ) -> Result<NoteLockState, StorageError> {
        let stored = {
            let connection = self.lock()?;
            lock::read_lock(&connection)?.ok_or_else(|| {
                StorageError::InvalidOperation("no note lock is set up for this workspace".into())
            })?
        };
        let key = lock::recover(&stored, recovery_code)?;
        let config = lock::replace_secret(&stored, &key, &request, now_ms)?;
        self.apply_operations(&[WorkspaceOperationEnvelope::v1(
            WorkspaceOperation::ConfigureNoteLock {
                lock: config,
                at: now_ms,
            },
        )])?;
        {
            let connection = self.lock()?;
            lock::record_unlock_attempt(&connection, Some(key.clone()), now_ms)?;
        }
        self.lock_session.set(Some(key))?;
        let connection = self.lock()?;
        lock::lock_state(&connection, true, now_ms)
    }

    fn change_note_lock_secret(
        &self,
        request: ReplaceNoteLockSecretRequest,
        now_ms: i64,
    ) -> Result<NoteLockState, StorageError> {
        let key = self.lock_session.key()?.ok_or_else(|| {
            StorageError::InvalidOperation("unlock your notes before changing the secret".into())
        })?;
        let stored = {
            let connection = self.lock()?;
            lock::read_lock(&connection)?.ok_or_else(|| {
                StorageError::InvalidOperation("no note lock is set up for this workspace".into())
            })?
        };
        let config = lock::replace_secret(&stored, &key, &request, now_ms)?;
        self.apply_operations(&[WorkspaceOperationEnvelope::v1(
            WorkspaceOperation::ConfigureNoteLock {
                lock: config,
                at: now_ms,
            },
        )])?;
        let connection = self.lock()?;
        lock::lock_state(&connection, true, now_ms)
    }

    fn relock_note_lock(&self) -> Result<NoteLockState, StorageError> {
        self.lock_session.set(None)?;
        let connection = self.lock()?;
        lock::lock_state(&connection, false, 0)
    }

    fn read_locked_documents(
        &self,
        note_ids: Option<&[String]>,
    ) -> Result<Vec<WorkspaceDocument>, StorageError> {
        let key = self.lock_session.key()?.ok_or_else(|| {
            StorageError::InvalidOperation("unlock your notes to read locked notes".into())
        })?;
        let connection = self.lock()?;
        lock::open_locked_documents(&connection, &key, note_ids)
    }

    fn remove_note_lock(&self, now_ms: i64) -> Result<OperationAck, StorageError> {
        if self.lock_session.key()?.is_none() {
            return Err(StorageError::InvalidOperation(
                "unlock your notes before removing the note lock".into(),
            ));
        }
        let locked_ids = {
            let connection = self.lock()?;
            let mut statement = connection
                .prepare("SELECT id FROM workspace_nodes WHERE locked_at IS NOT NULL ORDER BY id")
                .map_err(backend)?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(backend)?;
            rows.collect::<Result<Vec<_>, _>>().map_err(backend)?
        };
        let mut operations: Vec<WorkspaceOperationEnvelope> = locked_ids
            .into_iter()
            .map(|id| {
                WorkspaceOperationEnvelope::v1(WorkspaceOperation::SetNodeLocked {
                    id,
                    locked: false,
                    at: now_ms,
                })
            })
            .collect();
        operations.push(WorkspaceOperationEnvelope::v1(
            WorkspaceOperation::RemoveNoteLock { at: now_ms },
        ));
        let acknowledgement = self.apply_operations(&operations)?;
        self.lock_session.set(None)?;
        Ok(acknowledgement)
    }
}
