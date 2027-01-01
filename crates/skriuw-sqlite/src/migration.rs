use std::collections::BTreeMap;

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use sha2::{Digest, Sha256};
use skriuw_storage::StorageError;

use crate::error::backend;

pub(crate) const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        name: "initial",
        sql: include_str!("../migrations/0001_initial.sql"),
    },
    Migration {
        version: 2,
        name: "settings_document",
        sql: include_str!("../migrations/0002_settings_document.sql"),
    },
    Migration {
        version: 3,
        name: "relationships",
        sql: include_str!("../migrations/0003_relationships.sql"),
    },
    Migration {
        version: 4,
        name: "entity_provenance",
        sql: include_str!("../migrations/0004_entity_provenance.sql"),
    },
    Migration {
        version: 5,
        name: "pinned_nodes",
        sql: include_str!("../migrations/0005_pinned_nodes.sql"),
    },
    Migration {
        version: 6,
        name: "note_images",
        sql: include_str!("../migrations/0006_note_images.sql"),
    },
    Migration {
        version: 7,
        name: "typed_note_properties",
        sql: include_str!("../migrations/0007_typed_note_properties.sql"),
    },
    Migration {
        version: 8,
        name: "provider_import_receipts",
        sql: include_str!("../migrations/0008_provider_import_receipts.sql"),
    },
    Migration {
        version: 9,
        name: "note_covers",
        sql: include_str!("../migrations/0009_note_covers.sql"),
    },
    Migration {
        version: 10,
        name: "history_retry_backoff",
        sql: include_str!("../migrations/0010_history_retry_backoff.sql"),
    },
    Migration {
        version: 11,
        name: "sync_outbox",
        sql: include_str!("../migrations/0011_sync_outbox.sql"),
    },
    Migration {
        version: 12,
        name: "sync_inbound",
        sql: include_str!("../migrations/0012_sync_inbound.sql"),
    },
    Migration {
        version: 13,
        name: "sync_convergence",
        sql: include_str!("../migrations/0013_sync_convergence.sql"),
    },
    Migration {
        version: 14,
        name: "blocked_asset_content",
        sql: include_str!("../migrations/0014_blocked_asset_content.sql"),
    },
    Migration {
        version: 15,
        name: "blocked_operation_recovery",
        sql: include_str!("../migrations/0015_blocked_operation_recovery.sql"),
    },
    Migration {
        version: 16,
        name: "workspace_tasks",
        sql: include_str!("../migrations/0016_workspace_tasks.sql"),
    },
    Migration {
        version: 17,
        name: "workspace_prompts",
        sql: include_str!("../migrations/0017_workspace_prompts.sql"),
    },
    Migration {
        version: 18,
        name: "ai_run_history",
        sql: include_str!("../migrations/0018_ai_run_history.sql"),
    },
    Migration {
        version: 19,
        name: "note_annotations",
        sql: include_str!("../migrations/0019_note_annotations.sql"),
    },
    Migration {
        version: 20,
        name: "history_diff_stats",
        sql: include_str!("../migrations/0020_history_diff_stats.sql"),
    },
    Migration {
        version: 21,
        name: "sync_document_heads",
        sql: include_str!("../migrations/0021_sync_document_heads.sql"),
    },
    Migration {
        version: 22,
        name: "history_word_count",
        sql: include_str!("../migrations/0022_history_word_count.sql"),
    },
    Migration {
        version: 23,
        name: "automatic_convergence",
        sql: include_str!("../migrations/0023_automatic_convergence.sql"),
    },
    Migration {
        version: 24,
        name: "media_metadata",
        sql: include_str!("../migrations/0024_media_metadata.sql"),
    },
    Migration {
        version: 25,
        name: "note_cover_gradient",
        sql: include_str!("../migrations/0025_note_cover_gradient.sql"),
    },
    Migration {
        version: 26,
        name: "sync_encryption",
        sql: include_str!("../migrations/0026_sync_encryption.sql"),
    },
    Migration {
        version: 27,
        name: "note_lock",
        sql: include_str!("../migrations/0027_note_lock.sql"),
    },
    Migration {
        version: 28,
        name: "opened_file_state",
        sql: include_str!("../migrations/0028_opened_file_state.sql"),
    },
    Migration {
        version: 29,
        name: "sync_outbox_target_note",
        sql: include_str!("../migrations/0029_sync_outbox_target_note.sql"),
    },
    Migration {
        version: 30,
        name: "sync_entity_heads",
        sql: include_str!("../migrations/0030_sync_entity_heads.sql"),
    },
    Migration {
        version: 31,
        name: "deferred_operations",
        sql: include_str!("../migrations/0031_deferred_operations.sql"),
    },
    Migration {
        version: 32,
        name: "calendar",
        sql: include_str!("../migrations/0032_calendar.sql"),
    },
    Migration {
        version: 33,
        name: "calendar_mirror",
        sql: include_str!("../migrations/0033_calendar_mirror.sql"),
    },
    Migration {
        version: 34,
        name: "calendar_providers",
        sql: include_str!("../migrations/0034_calendar_providers.sql"),
    },
    Migration {
        version: 35,
        name: "media_folders",
        sql: include_str!("../migrations/0035_media_folders.sql"),
    },
    Migration {
        version: 36,
        name: "task_reminders",
        sql: include_str!("../migrations/0036_task_reminders.sql"),
    },
    Migration {
        version: 37,
        name: "note_embeddings",
        sql: include_str!("../migrations/0037_note_embeddings.sql"),
    },
    Migration {
        version: 38,
        name: "image_text",
        sql: include_str!("../migrations/0038_image_text.sql"),
    },
    Migration {
        version: 39,
        name: "calendar_links",
        sql: include_str!("../migrations/0039_calendar_links.sql"),
    },
];

pub(crate) struct Migration {
    pub(crate) version: i64,
    pub(crate) name: &'static str,
    pub(crate) sql: &'static str,
}

pub(crate) struct AppliedMigration {
    pub(crate) name: String,
    pub(crate) checksum: String,
}

pub(crate) fn validate_migration_list() -> Result<(), StorageError> {
    for (index, migration) in MIGRATIONS.iter().enumerate() {
        let expected = index as i64 + 1;
        if migration.version != expected || migration.name.trim().is_empty() {
            return Err(StorageError::Backend(format!(
                "invalid embedded migration at position {expected}"
            )));
        }
    }
    Ok(())
}

pub(crate) fn upgrade_legacy_ledger(connection: &mut Connection) -> Result<(), StorageError> {
    let columns = table_columns(connection, "schema_migrations")?;
    if columns.iter().any(|column| column == "checksum") {
        return Ok(());
    }
    let legacy = connection
        .query_row(
            "SELECT version, name, applied_at FROM schema_migrations",
            [],
            |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                ))
            },
        )
        .optional()
        .map_err(backend)?;
    let Some((1, name, applied_at)) = legacy else {
        return Err(StorageError::Backend(
            "unsupported legacy migration ledger".into(),
        ));
    };
    if name != "initial"
        || !table_columns(connection, "history_cache")?
            .iter()
            .any(|column| column == "commit_id")
        || table_columns(connection, "git_outbox")?.is_empty()
    {
        return Err(StorageError::Backend(
            "unsupported legacy pre-release database shape".into(),
        ));
    }

    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(backend)?;
    transaction
        .execute_batch(
            "ALTER TABLE history_cache RENAME COLUMN commit_id TO version_id;\
             ALTER TABLE git_outbox RENAME TO history_outbox;\
             DROP INDEX git_outbox_created;\
             ALTER TABLE history_outbox ADD COLUMN claimed_by TEXT;\
             ALTER TABLE history_outbox ADD COLUMN claimed_at INTEGER;\
             ALTER TABLE history_outbox ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0 \
                 CHECK (attempts >= 0);\
             ALTER TABLE history_outbox ADD COLUMN last_error TEXT;\
             CREATE INDEX history_outbox_claim \
                 ON history_outbox(claimed_at, created_at, id);\
             ALTER TABLE schema_migrations RENAME TO schema_migrations_legacy;\
             CREATE TABLE schema_migrations (\
                 version INTEGER PRIMARY KEY,\
                 name TEXT NOT NULL,\
                 checksum TEXT NOT NULL,\
                 applied_at INTEGER NOT NULL\
             ) STRICT;",
        )
        .map_err(backend)?;
    transaction
        .execute(
            "INSERT INTO schema_migrations(version, name, checksum, applied_at) \
             VALUES (1, 'initial', ?1, ?2)",
            params![checksum(MIGRATIONS[0].sql), applied_at],
        )
        .map_err(backend)?;
    transaction
        .execute("DROP TABLE schema_migrations_legacy", [])
        .map_err(backend)?;
    transaction
        .pragma_update(None, "user_version", 1)
        .map_err(backend)?;
    transaction.commit().map_err(backend)
}

pub(crate) fn table_columns(
    connection: &Connection,
    table: &str,
) -> Result<Vec<String>, StorageError> {
    if !table
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return Err(StorageError::Backend("invalid table identifier".into()));
    }
    let mut statement = connection
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(backend)?;
    statement
        .query_map([], |row| row.get::<_, String>(1))
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_migrations(
    connection: &Connection,
) -> Result<BTreeMap<i64, AppliedMigration>, StorageError> {
    let mut statement = connection
        .prepare("SELECT version, name, checksum FROM schema_migrations ORDER BY version")
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((
                row.get::<_, i64>(0)?,
                AppliedMigration {
                    name: row.get(1)?,
                    checksum: row.get(2)?,
                },
            ))
        })
        .map_err(backend)?;
    rows.collect::<Result<BTreeMap<_, _>, _>>().map_err(backend)
}

pub(crate) fn verify_migration(
    migration: &Migration,
    applied: &AppliedMigration,
) -> Result<(), StorageError> {
    if applied.name != migration.name {
        return Err(StorageError::Backend(format!(
            "migration {} name drift: database has {}, application has {}",
            migration.version, applied.name, migration.name
        )));
    }
    let expected = checksum(migration.sql);
    if applied.checksum != expected {
        return Err(StorageError::Backend(format!(
            "migration {} checksum drift",
            migration.version
        )));
    }
    Ok(())
}

pub(crate) fn checksum(sql: &str) -> String {
    format!("{:x}", Sha256::digest(sql.as_bytes()))
}

#[cfg(test)]
mod tests {
    use super::{MIGRATIONS, checksum};

    const MIRROR_TABLES: [&str; 4] = [
        "mirror_calendars",
        "mirror_calendar_events",
        "mirror_calendar_event_details",
        "mirror_calendar_series_bounds",
    ];

    fn rows(connection: &rusqlite::Connection, table: &str) -> Vec<Vec<rusqlite::types::Value>> {
        let mut statement = connection
            .prepare(&format!("SELECT * FROM {table} ORDER BY 1"))
            .expect("prepare");
        let columns = statement.column_count();
        statement
            .query_map([], |row| (0..columns).map(|index| row.get(index)).collect())
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("rows")
    }

    #[test]
    fn widening_calendar_providers_keeps_mirrored_events() {
        let connection = rusqlite::Connection::open_in_memory().expect("open");
        connection
            .pragma_update(None, "foreign_keys", "ON")
            .expect("foreign keys");
        for migration in &MIGRATIONS[..33] {
            connection.execute_batch(migration.sql).expect("migration");
        }
        connection
            .execute_batch(
                "INSERT INTO calendar_connections VALUES ('acct', 'google', 'me@example.com', 1, NULL, NULL);
                 INSERT INTO mirror_calendars (id, connection_id, remote_id, name, color, access, default_zone, sync_token, created_at, updated_at)
                     VALUES ('gc1', 'acct', 'primary', 'Me', 'blue', 'owner', 'UTC', 'token', 1, 1);
                 INSERT INTO mirror_calendar_events (id, calendar_id, uid, start_kind, start_local, end_local, first_day, last_day, title, location, transparency, status, created_at, updated_at, remote_id)
                     VALUES ('gc1-e', 'gc1', 'e', 'date', '2026-12-01', '2026-12-02', '2026-12-01', '2026-12-01', 'Party', '', 'busy', 'confirmed', 1, 1, 'e');
                 INSERT INTO mirror_calendar_event_details VALUES ('gc1-e', 'Cake');
                 INSERT INTO mirror_calendar_series_bounds VALUES ('gc1-e', '2026-12-01', '9999-12-31', 1, '2026a');",
            )
            .expect("seed");
        let mirrored = MIRROR_TABLES.map(|table| rows(&connection, table));
        assert!(mirrored.iter().all(|table| table.len() == 1));
        connection
            .execute_batch(MIGRATIONS[33].sql)
            .expect("widen providers");
        let count = |table: &str| -> i64 {
            connection
                .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |row| {
                    row.get(0)
                })
                .expect("count")
        };
        assert_eq!(
            MIRROR_TABLES.map(|table| rows(&connection, table)),
            mirrored
        );
        connection
            .execute(
                "INSERT INTO calendar_connections VALUES ('work', 'outlook', 'me@outlook.com', 2, NULL, NULL)",
                [],
            )
            .expect("outlook connection");
        for migration in &MIGRATIONS[34..39] {
            connection.execute_batch(migration.sql).expect("migration");
        }
        assert_eq!(
            MIRROR_TABLES.map(|table| rows(&connection, table)),
            mirrored
        );
        let providers: Vec<(String, String, String, i64)> = connection
            .prepare(
                "SELECT id, provider, account, created_at FROM calendar_connections ORDER BY id",
            )
            .expect("prepare")
            .query_map([], |row| {
                Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?))
            })
            .expect("query")
            .collect::<Result<_, _>>()
            .expect("connections");
        assert_eq!(
            providers,
            [
                ("acct".into(), "google".into(), "me@example.com".into(), 1),
                ("work".into(), "outlook".into(), "me@outlook.com".into(), 2),
            ]
        );
        let connect = |id: &str, provider: &str| {
            connection.execute(
                "INSERT INTO calendar_connections (id, provider, account, created_at) VALUES (?1, ?2, 'Team', 3)",
                [id, provider],
            )
        };
        connect("link", "ics").expect("calendar link");
        assert!(connect("other", "unknown").is_err());
        connection
            .execute("DELETE FROM calendar_connections WHERE id = 'acct'", [])
            .expect("disconnect");
        assert!(MIRROR_TABLES.iter().all(|table| count(table) == 0));
        assert_eq!(
            connection
                .query_row("PRAGMA foreign_key_check", [], |_| Ok(()))
                .ok(),
            None
        );
    }

    /// Applied migrations are byte-immutable: `verify_migration` compares the
    /// ledger's stored checksum against the embedded SQL, so ANY edit to a
    /// shipped migration file — even a comment or whitespace change — bricks
    /// every existing database with "checksum drift" at boot. The 2026-08-12
    /// repository hoist rewrote a doc path inside 0013's comment and broke
    /// exactly this way. New schema changes go in a NEW migration file, and
    /// its checksum gets appended here in the same commit.
    #[test]
    fn shipped_migrations_are_byte_immutable() {
        const SHIPPED: &[(i64, &str)] = &[
            (
                1,
                "92b58c89acc0de517e594c418596abfe84947976a774250eacebb49e34ec3e23",
            ),
            (
                2,
                "5ef489b5792913a5f3a19f3e6b35c0eab81b7eba6522c86ea458a00d4fa5221f",
            ),
            (
                3,
                "2868267fb5d01685fab029b71ceb3cf81c64c2b7e4a20bb581acc9b0de61da4d",
            ),
            (
                4,
                "ef42f83abf025d0f8f7738d1128fd6cf5a7bfc7a801ea10676a6acdba000285e",
            ),
            (
                5,
                "3d70092245a75dfce55f1d7ad1976cb4706d87dd81cdd81459f5f921aa4b3437",
            ),
            (
                6,
                "e2755093f801ab332a6192f1ec9c01b46cc7673b1f7b817e32113f46a80998d2",
            ),
            (
                7,
                "ec28d007d9a471b4e97856d9be7fc36cd3a0af257a879d3d2ef8cdef9921943e",
            ),
            (
                8,
                "2de6362349327cfad8b845869aba0105b673070a73a14785efed8a24ec5fd99f",
            ),
            (
                9,
                "1894937a6f2af02302a298864e8b2690897e1d1c23c70eda39a209c16351d491",
            ),
            (
                10,
                "ae59eddb2136d99b2e699d944481572a22f1de97db6ece50681f8b0fe5bf607d",
            ),
            (
                11,
                "f1fc816a87bde3beab29318285450ad46612b787056cebebd361f5d68acf90ca",
            ),
            (
                12,
                "6834f7973659ba720ce97720a86e54857b90e82a127dffcce3ffa64b8e474e40",
            ),
            (
                13,
                "730f5a92ef87572450d1a0485d9a24acf7bad458b32cf850622d19566d6c385d",
            ),
            (
                14,
                "77e4869ca89cc09a68dd2406a5b6703822a726c9a23db07aa31d87e886e1cc30",
            ),
            (
                15,
                "673715ccb46d2a1e71cc845baed1589bfc44f1e34141fa56237aa3ab74ffcbd7",
            ),
            (
                16,
                "9d8f5b49f2366da48ec595071c80b003bf53e4f5890783799bb778e469de88db",
            ),
            (
                17,
                "7b9d76fd971a25795d953398266d0d7c94ed71db831951dc8a75e991b4c8c993",
            ),
            (
                18,
                "290198b06cf8a02ef4300a7c9599ec696c6b05f0dfdf4c90e22731f569c20725",
            ),
            (
                19,
                "c03e157ab01c7e970ec42663c4c22d1e934e3eb8aaff44368700cda1219f9db2",
            ),
            (
                20,
                "ed5f96b13b1e02fbfe941bdf886fe89b05e298b459f163229b3352e9c709122c",
            ),
            (
                21,
                "5e5d566989fd590cbc757ce8aca82a84d1c5a064c5e714a9eac1f06b954fe3a6",
            ),
            (
                22,
                "12ed51da7e6ca5c725ffd407edc6ba033369005011c1660faf28f7cc68b0ffb5",
            ),
            (
                23,
                "441305db66ad147cc9b4c04c08b7719140a850f5b3a5d92530879181e9eea915",
            ),
            (
                24,
                "989c42e9d529d9b73d8bd1bd079b27fa407a351fccd9b59d7ba306607c60c781",
            ),
            (
                25,
                "a2bb087f0fd1e0c75337ec420444aa8e3f910b623ee2b9da57ee40f842ae60a2",
            ),
            (
                26,
                "a73dea0ff37e198a0b8ac1a8ff855b56ef594ed89b9611f3e2adc40ad744ecb8",
            ),
            (
                27,
                "fb6ee0596d1172d0003d7b03c41d21f9ce8292bb606367b0481f09358932d557",
            ),
            (
                28,
                "bbb5804847ff64ca0b9a6a29741cfd26ca7cd9324e0619d8039e5cf9220c534f",
            ),
            (
                29,
                "72697002e04ce9096b3d565aa6969c7cd9021d9968fba7d7452ca3aad86428f0",
            ),
            (
                30,
                "5a9372b2a2bb141fb460cca73e1699d9cf6985bc9255cb0fb9a28873ffb3e4bc",
            ),
            (
                31,
                "3ff775329acd11df6f491bf045c7278a28c9e80b0a6b32f3fc228039f656031f",
            ),
            (
                32,
                "9071455effadd76a7630a61b814f0ea190999e39a1a939823aff7238d1fff4b4",
            ),
            (
                33,
                "96f01072c2523ae9a177bc007691231ea623c287db253935b4f9a6a37574808f",
            ),
            (
                34,
                "197d96ab8617d25c1239b23ea308c9f69c9188d357971087a2cc6ebf49a08bba",
            ),
            (
                35,
                "400abb774244c02de99e4b5d91e72af32c5bd2e8f314f41f7dda0de292036d59",
            ),
            (
                36,
                "84f8dd1b1e2a10d0736a63bd90637babac2a45783a956fa1d1294cb67dd858e2",
            ),
            (
                37,
                "9c80ce530734a0c42c5955d9ba951fadb9a0ea4ceeef6042e6d05678659106ff",
            ),
            (
                38,
                "694b1c2159e4a114782d585a1ca81f5c320873f03e15a65600f82c724e0a97bb",
            ),
            (
                39,
                "23a9c7ed7339f5327b73e7c5c76d6a7d13b047830ce9d530ce7c01dbf36e0ddb",
            ),
        ];
        assert_eq!(MIGRATIONS.len(), SHIPPED.len(), "append new checksums here");
        for (migration, (version, shipped)) in MIGRATIONS.iter().zip(SHIPPED) {
            assert_eq!(migration.version, *version);
            assert_eq!(
                checksum(migration.sql),
                *shipped,
                "migration {} ({}) changed after shipping; add a new migration instead",
                migration.version,
                migration.name,
            );
        }
    }
}
