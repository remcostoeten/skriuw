use super::*;

fn unknown(operation_id: &str, server_sequence: u64, name: &str) -> ReplicatedWorkspaceOperation {
    let raw = json!({
        "form": "inline",
        "operation": {
            "protocolVersion": 1,
            "operation": {"type": "create_calendar_connection", "id": name, "name": name, "at": 1}
        }
    });
    ReplicatedWorkspaceOperation {
        operation_id: operation_id.into(),
        device_id: "device-later".into(),
        client_sequence: server_sequence,
        base_server_sequence: 0,
        server_sequence,
        payload: serde_json::from_value(raw).expect("an unknown operation decodes"),
    }
}

fn folder_op(id: &str, title: &str, at: i64) -> WorkspaceOperation {
    WorkspaceOperation::CreateFolder {
        id: id.into(),
        title: title.into(),
        placement: NodePlacement::last(None),
        at,
    }
}

fn rename(id: &str, title: &str, at: i64) -> WorkspaceOperation {
    WorkspaceOperation::RenameNode {
        id: id.into(),
        title: title.into(),
        at,
    }
}

/// Stands for the state after an update: a row this build can read again
/// still waits with the outcome it got from the build that could not.
fn defer_known(
    storage: &SqliteWorkspace,
    operation_id: &str,
    server_sequence: u64,
    operation: WorkspaceOperation,
) {
    let json = serde_json::to_string(&op(operation)).expect("envelope json");
    let connection = storage.lock().expect("database lock");
    connection
        .execute(
            "INSERT INTO sync_received_operations(operation_id, device_id, client_sequence, \
             base_server_sequence, server_sequence, operation_json, outcome, reason, detail, \
             received_at) VALUES (?1, 'device-later', ?2, 0, ?2, ?3, 'deferred', 'unknown_type', \
             NULL, 5)",
            rusqlite::params![operation_id, server_sequence as i64, json],
        )
        .expect("insert deferred row");
}

fn titles(storage: &SqliteWorkspace) -> Vec<String> {
    let mut titles: Vec<_> = storage
        .bootstrap()
        .expect("bootstrap")
        .nodes
        .into_iter()
        .map(|node| node.title)
        .collect();
    titles.sort();
    titles
}

fn outcomes(storage: &SqliteWorkspace) -> Vec<(String, String, Option<String>)> {
    received_rows(storage)
        .into_iter()
        .map(|row| (row.operation_id, row.outcome, row.reason))
        .collect()
}

fn stored_json(storage: &SqliteWorkspace, operation_id: &str) -> String {
    storage
        .lock()
        .expect("database lock")
        .query_row(
            "SELECT operation_json FROM sync_received_operations WHERE operation_id = ?1",
            [operation_id],
            |row| row.get(0),
        )
        .expect("stored json")
}

#[test]
fn a_deferred_row_advances_the_cursor_and_changes_nothing() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    let outcomes_now = storage
        .apply_remote_operations(
            &[
                remote(
                    "op-1",
                    "device-remote",
                    1,
                    1,
                    folder_op("folder-1", "Kept", 1),
                ),
                unknown("op-2", 2, "cal-1"),
            ],
            20,
        )
        .expect("apply");
    assert!(matches!(outcomes_now[1], RemoteSyncApplyOutcome::Deferred));
    assert_eq!(titles(&storage), ["Kept"]);
    assert_eq!(
        storage
            .sync_connection()
            .expect("connection")
            .expect("active")
            .observed_server_sequence,
        2
    );
    assert_eq!(storage.deferred_operation_count().expect("count"), 1);
    assert_eq!(
        outcomes(&storage)[1],
        (
            "op-2".into(),
            "deferred".into(),
            Some("unknown_type".into())
        )
    );
    assert!(stored_json(&storage, "op-2").contains("create_calendar_connection"));
}

#[test]
fn a_redelivered_deferred_row_is_a_duplicate() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    storage
        .apply_remote_operations(&[unknown("op-1", 1, "cal-1")], 20)
        .expect("first delivery");
    assert_eq!(
        storage
            .apply_remote_operations(&[unknown("op-1", 1, "cal-1")], 30)
            .expect("redelivery"),
        vec![RemoteSyncApplyOutcome::Duplicate]
    );
    assert!(
        storage
            .apply_remote_operations(&[unknown("op-1", 1, "cal-2")], 31)
            .is_err(),
        "a reused identity with other content is refused"
    );
}

#[test]
fn replay_applies_in_server_order() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 2);
    defer_known(&storage, "op-1", 1, folder_op("folder-1", "First", 1));
    defer_known(&storage, "op-2", 2, rename("folder-1", "Second", 2));
    let replayed = storage.replay_deferred_operations(40).expect("replay");
    assert_eq!(replayed.len(), 2);
    assert_eq!(titles(&storage), ["Second"]);
    assert_eq!(storage.deferred_operation_count().expect("count"), 0);
    assert!(
        outcomes(&storage)
            .iter()
            .all(|(_, outcome, _)| outcome == "applied")
    );
}

#[test]
fn replay_rewrites_the_stored_json() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 1);
    defer_known(&storage, "op-1", 1, folder_op("folder-1", "First", 1));
    storage.replay_deferred_operations(40).expect("replay");
    let envelope = op(folder_op("folder-1", "First", 1));
    assert_eq!(
        stored_json(&storage, "op-1"),
        serde_json::to_string(&envelope).expect("json")
    );
    let redelivered = remote(
        "op-1",
        "device-later",
        1,
        1,
        folder_op("folder-1", "First", 1),
    );
    assert_eq!(
        storage
            .apply_remote_operations(&[redelivered], 50)
            .expect("redelivery"),
        vec![RemoteSyncApplyOutcome::Duplicate]
    );
}

#[test]
fn replay_never_overwrites_a_later_write() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    storage
        .apply_remote_operations(
            &[remote(
                "op-1",
                "device-remote",
                1,
                1,
                folder_op("folder-1", "Start", 1),
            )],
            20,
        )
        .expect("create");
    defer_known(&storage, "op-2", 2, rename("folder-1", "Older rename", 2));
    {
        let connection = storage.lock().expect("database lock");
        connection
            .execute(
                "UPDATE sync_connection SET observed_server_sequence = 2 WHERE singleton = 1",
                [],
            )
            .expect("cursor past the deferred row");
    }
    storage
        .apply_remote_operations(
            &[remote(
                "op-3",
                "device-remote",
                2,
                3,
                rename("folder-1", "Newer rename", 3),
            )],
            30,
        )
        .expect("later rename");
    storage.replay_deferred_operations(40).expect("replay");
    assert_eq!(titles(&storage), ["Newer rename"]);
    assert_eq!(
        outcomes(&storage)[1],
        (
            "op-2".into(),
            "superseded".into(),
            Some("concurrent_field_edit".into())
        )
    );
}

#[test]
fn replay_leaves_what_is_still_unknown() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    storage
        .apply_remote_operations(&[unknown("op-1", 1, "cal-1")], 20)
        .expect("defer");
    defer_known(&storage, "op-2", 2, folder_op("folder-2", "Readable", 2));
    let replayed = storage.replay_deferred_operations(40).expect("replay");
    assert_eq!(replayed.len(), 1);
    assert_eq!(titles(&storage), ["Readable"]);
    assert_eq!(storage.deferred_operation_count().expect("count"), 1);
}

#[test]
fn a_missing_dependency_behind_a_gap_stays_deferred() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    let outcomes_now = storage
        .apply_remote_operations(
            &[
                unknown("op-1", 1, "cal-1"),
                remote(
                    "op-2",
                    "device-remote",
                    1,
                    2,
                    rename("folder-later", "Renamed", 2),
                ),
            ],
            20,
        )
        .expect("apply");
    assert_eq!(
        outcomes_now,
        vec![
            RemoteSyncApplyOutcome::Deferred,
            RemoteSyncApplyOutcome::Deferred
        ]
    );
    assert_eq!(
        outcomes(&storage)[1],
        (
            "op-2".into(),
            "deferred".into(),
            Some("behind_deferred".into())
        )
    );
    storage.replay_deferred_operations(40).expect("replay");
    assert_eq!(
        outcomes(&storage)[1],
        (
            "op-2".into(),
            "deferred".into(),
            Some("behind_deferred".into())
        ),
        "the target may come out of the operation that is still unreadable"
    );
}

#[test]
fn replay_creates_tombstones_with_provenance() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    storage
        .apply_remote_operations(
            &[remote(
                "op-1",
                "device-remote",
                1,
                1,
                WorkspaceOperation::CreateTag {
                    tag: WorkspaceTag {
                        id: "tag-1".into(),
                        name: "later".into(),
                        color: None,
                        created_at: 1,
                        updated_at: 1,
                        created_in: None,
                    },
                },
            )],
            20,
        )
        .expect("create tag");
    defer_known(
        &storage,
        "op-2",
        2,
        WorkspaceOperation::DeleteTag { id: "tag-1".into() },
    );
    storage.replay_deferred_operations(40).expect("replay");
    let tombstone = storage
        .sync_tombstones()
        .expect("tombstones")
        .into_iter()
        .find(|tombstone| tombstone.entity_id == "tag-1")
        .expect("tombstone");
    assert_eq!(tombstone.operation_id.as_deref(), Some("op-2"));
    assert_eq!(tombstone.server_sequence, Some(2));
}

#[test]
fn an_unappliable_replay_is_superseded_and_the_rest_applies() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 2);
    defer_known(
        &storage,
        "op-1",
        1,
        WorkspaceOperation::DeleteTag { id: String::new() },
    );
    defer_known(&storage, "op-2", 2, folder_op("folder-2", "Applied", 2));
    storage.replay_deferred_operations(40).expect("replay");
    assert_eq!(titles(&storage), ["Applied"]);
    assert_eq!(outcomes(&storage)[0].1, "superseded");
    assert_eq!(storage.deferred_operation_count().expect("count"), 0);
}

#[test]
fn rehydration_drops_deferred_rows() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    storage
        .apply_remote_operations(&[unknown("op-1", 1, "cal-1")], 20)
        .expect("defer");
    let archive = SqliteWorkspace::open_in_memory()
        .expect("open source")
        .export_archive(5)
        .expect("export");
    storage
        .rehydrate_from_checkpoint(&archive, 1)
        .expect("rehydrate");
    assert_eq!(storage.deferred_operation_count().expect("count"), 0);
}

#[test]
fn migration_0031_keeps_every_received_row() {
    let mut connection = Connection::open_in_memory().expect("open raw database");
    SqliteWorkspace::configure(&connection).expect("configure database");
    connection
        .execute_batch(
            "CREATE TABLE schema_migrations (\
                 version INTEGER PRIMARY KEY,\
                 name TEXT NOT NULL,\
                 checksum TEXT NOT NULL,\
                 applied_at INTEGER NOT NULL\
             ) STRICT;",
        )
        .expect("create ledger");
    for migration in MIGRATIONS.iter().filter(|migration| migration.version < 31) {
        connection
            .execute_batch(migration.sql)
            .expect("apply pre-0031 migration");
        connection
            .execute(
                "INSERT INTO schema_migrations(version, name, checksum, applied_at) \
                 VALUES (?1, ?2, ?3, 1)",
                rusqlite::params![migration.version, migration.name, checksum(migration.sql)],
            )
            .expect("record migration");
    }
    connection
        .execute_batch(
            "INSERT INTO sync_received_operations(operation_id, device_id, client_sequence, \
             base_server_sequence, server_sequence, operation_json, outcome, reason, detail, \
             received_at) VALUES \
             ('op-1', 'device-a', 1, 0, 1, '{}', 'applied', NULL, NULL, 1), \
             ('op-2', 'device-a', 2, 0, 2, '{}', 'superseded', 'domain_conflict', 'x', 2);",
        )
        .expect("seed received rows");

    SqliteWorkspace::migrate(&mut connection).expect("upgrade database");
    let rows = connection
        .prepare(
            "SELECT operation_id, outcome, reason, detail FROM sync_received_operations \
             ORDER BY server_sequence",
        )
        .expect("prepare")
        .query_map([], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, String>(1)?,
                row.get::<_, Option<String>>(2)?,
                row.get::<_, Option<String>>(3)?,
            ))
        })
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("collect");
    assert_eq!(
        rows,
        vec![
            ("op-1".into(), "applied".into(), None, None),
            (
                "op-2".into(),
                "superseded".into(),
                Some("domain_conflict".into()),
                Some("x".into())
            ),
        ]
    );
    assert!(
        table_columns(&connection, "sync_connection")
            .expect("columns")
            .contains(&"latched_capability".to_string())
    );
}

fn latched(storage: &SqliteWorkspace) -> u16 {
    storage
        .lock()
        .expect("database lock")
        .query_row(
            "SELECT latched_capability FROM sync_connection WHERE singleton = 1",
            [],
            |row| row.get(0),
        )
        .expect("latch")
}

#[test]
fn the_latch_survives_rehydration_and_not_a_new_connection() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    connect_at_cursor(&storage, 0);
    let source = SqliteWorkspace::open_in_memory().expect("open source");
    let mut later = source.export_archive(5).expect("export");
    later.archive_version = 8;
    storage
        .hydrate_from_checkpoint(&later, 1)
        .expect("hydrate archive 8 in part");
    assert_eq!(latched(&storage), 3);
    let view = storage.sync_capability().expect("view");
    assert_eq!(view.archive_incomplete, Some(8));
    assert_eq!(view.new_operations, skriuw_domain::NewOperationGate::Open);

    let current = source.export_archive(6).expect("export");
    storage
        .rehydrate_from_checkpoint(&current, 2)
        .expect("rehydrate a full archive");
    assert_eq!(latched(&storage), 3, "rehydration keeps the latch");
    assert_eq!(
        storage.sync_capability().expect("view").archive_incomplete,
        None
    );

    storage.disconnect_sync(100).expect("disconnect");
    storage
        .replace_from_archive(&current)
        .expect("replace the workspace");
    connect_at_cursor(&storage, 0);
    assert_eq!(latched(&storage), 1, "a new connection starts unlatched");
}

#[test]
fn the_capability_view_follows_what_the_worker_reports() {
    let storage = SqliteWorkspace::open_in_memory().expect("open database");
    assert_eq!(
        storage.sync_capability().expect("view").new_operations,
        skriuw_domain::NewOperationGate::Open,
        "a workspace that does not sync is never locked"
    );
    connect_at_cursor(&storage, 0);
    assert_eq!(
        storage.sync_capability().expect("view").new_operations,
        skriuw_domain::NewOperationGate::LockedUnknown
    );
    assert!(
        storage
            .record_peer_capability(Some(0), Some(2), 50)
            .expect("record")
    );
    assert!(
        !storage
            .record_peer_capability(Some(0), Some(2), 60)
            .expect("same answer")
    );
    assert_eq!(
        storage.sync_capability().expect("view").new_operations,
        skriuw_domain::NewOperationGate::LockedOlderDevices
    );
    storage.accept_older_device_pause(70).expect("accept");
    assert_eq!(
        storage.sync_capability().expect("view").new_operations,
        skriuw_domain::NewOperationGate::Open
    );
    assert!(
        storage
            .record_peer_capability(None, None, 80)
            .expect("rolled back")
    );
    assert_eq!(
        storage.sync_capability().expect("view").new_operations,
        skriuw_domain::NewOperationGate::LockedUnknown
    );
    assert!(
        storage
            .bootstrap()
            .expect("bootstrap")
            .sync_capability
            .is_some()
    );
}
