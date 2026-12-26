//! Opening a database: pragmas, migrations and one-time data upgrades.

use std::{path::Path, sync::Mutex, time::Duration};

use rusqlite::{Connection, TransactionBehavior, params};
use skriuw_storage::StorageError;

use crate::SqliteWorkspace;
use crate::error::backend;
use crate::lock::LockSession;
use crate::migration::{
    MIGRATIONS, checksum, read_migrations, upgrade_legacy_ledger, validate_migration_list,
    verify_migration,
};

/// A single save runs about twenty distinct cached statements; rusqlite's
/// default of 16 would evict them on every save.
const PREPARED_STATEMENT_CACHE_CAPACITY: usize = 128;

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

    pub(crate) fn configure(connection: &Connection) -> Result<(), StorageError> {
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

    pub(crate) fn migrate(connection: &mut Connection) -> Result<(), StorageError> {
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
}
