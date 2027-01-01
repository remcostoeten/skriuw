use super::*;
use skriuw_domain::{
    CalendarChange, CalendarEvent, CalendarEventChange, CalendarEventDetails, CalendarEventLink,
    CalendarEventStatus, CalendarEventTime, CreateCalendar, CreateCalendarEvent, DeleteCalendar,
    DeleteCalendarEvent, EventStatus, ImportCalendarEvents, SplitCalendarSeries, SplitFrom,
    Transparency, UpdateCalendar, UpdateCalendarEvent, WorkspaceCalendar,
};
use skriuw_storage::WorkspaceMaintenance;

fn calendar(id: &str, name: &str) -> WorkspaceCalendar {
    WorkspaceCalendar {
        id: id.into(),
        name: name.into(),
        color: "blue".into(),
        default_zone: "Europe/Amsterdam".into(),
        default_reminders: vec![10],
        created_at: 1,
        updated_at: 1,
    }
}

fn weekly_time() -> CalendarEventTime {
    serde_json::from_value(json!({
        "start": { "kind": "zoned", "local": "2026-12-01T09:00:00", "tz": "Europe/Amsterdam" },
        "end": { "kind": "zoned", "local": "2026-12-01T10:00:00", "tz": "Europe/Amsterdam" },
        "rrule": "FREQ=WEEKLY;COUNT=6", "rdates": [], "exdates": []
    }))
    .expect("time")
}

fn day_time(day: &str, next: &str) -> CalendarEventTime {
    serde_json::from_value(json!({
        "start": { "kind": "date", "date": day },
        "end": { "kind": "date", "date": next },
        "rrule": null, "rdates": [], "exdates": []
    }))
    .expect("time")
}

fn event(id: &str, calendar_id: &str, time: CalendarEventTime) -> CalendarEvent {
    CalendarEvent {
        id: id.into(),
        calendar_id: calendar_id.into(),
        uid: format!("{id}@skriuw.com"),
        series_id: None,
        original_start: None,
        split_from: None,
        time,
        details: CalendarEventDetails {
            title: "Standup".into(),
            location: String::new(),
            description: "Notes".into(),
            reminders: vec![],
            transparency: Transparency::Busy,
        },
        status: CalendarEventStatus {
            status: EventStatus::Confirmed,
        },
        link: CalendarEventLink {
            note_id: None,
            task_id: None,
        },
        created_at: 2,
        updated_at: 2,
    }
}

fn override_of(id: &str, master: &str, original: &str) -> CalendarEvent {
    let mut child = event(id, "cal", weekly_time());
    child.time.rrule = None;
    child.series_id = Some(master.into());
    child.original_start = Some(original.into());
    child
}

fn create_calendar(calendar: WorkspaceCalendar) -> WorkspaceOperationEnvelope {
    op(WorkspaceOperation::CreateCalendar(CreateCalendar {
        calendar,
    }))
}

fn create_event(event: CalendarEvent) -> WorkspaceOperationEnvelope {
    op(WorkspaceOperation::CreateCalendarEvent(
        CreateCalendarEvent {
            event: Box::new(event),
        },
    ))
}

fn rename_event(id: &str, title: &str, at: i64) -> WorkspaceOperation {
    let mut details = event(id, "cal", weekly_time()).details;
    details.title = title.into();
    WorkspaceOperation::UpdateCalendarEvent(UpdateCalendarEvent {
        id: id.into(),
        change: Box::new(CalendarEventChange::Details { details }),
        at,
    })
}

fn cancel_event(id: &str, at: i64) -> WorkspaceOperation {
    WorkspaceOperation::UpdateCalendarEvent(UpdateCalendarEvent {
        id: id.into(),
        change: Box::new(CalendarEventChange::Status {
            status: CalendarEventStatus {
                status: EventStatus::Cancelled,
            },
        }),
        at,
    })
}

fn rows(storage: &SqliteWorkspace, sql: &str) -> Vec<String> {
    let connection = storage.lock().expect("lock");
    let mut statement = connection.prepare(sql).expect("prepare");
    statement
        .query_map([], |row| row.get::<_, String>(0))
        .expect("query")
        .collect::<Result<Vec<_>, _>>()
        .expect("rows")
}

fn read(storage: &SqliteWorkspace, id: &str) -> Option<CalendarEvent> {
    let connection = storage.lock().expect("lock");
    crate::calendar::read_event(&connection, id).expect("read event")
}

fn held(storage: &SqliteWorkspace) -> Vec<String> {
    rows(
        storage,
        "SELECT id FROM calendars WHERE held = 1 UNION ALL \
         SELECT id FROM calendar_events WHERE held = 1 ORDER BY 1",
    )
}

fn outbox_types(storage: &SqliteWorkspace) -> Vec<String> {
    rows(
        storage,
        "SELECT json_extract(operation_json, '$.operation.type') FROM sync_outbox \
         ORDER BY client_sequence",
    )
    .into_iter()
    .filter(|kind| kind.contains("calendar"))
    .collect()
}

/// A connection whose Worker and peers allow calendar writing.
fn open_gate(storage: &SqliteWorkspace) {
    storage
        .record_peer_capability(Some(1), Some(2), 10)
        .expect("record capability");
}

fn connected_open() -> SqliteWorkspace {
    let storage = connected_fresh();
    open_gate(&storage);
    storage
}

fn seeded(storage: &SqliteWorkspace) {
    storage
        .apply_operations(&[
            create_calendar(calendar("cal", "Home")),
            create_event(event("weekly", "cal", weekly_time())),
        ])
        .expect("seed");
}

#[test]
fn create_update_delete_round_trip() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[
            op(rename_event("weekly", "Retro", 3)),
            op(WorkspaceOperation::UpdateCalendar(UpdateCalendar {
                id: "cal".into(),
                change: CalendarChange::Color {
                    color: "teal".into(),
                },
                at: 3,
            })),
        ])
        .expect("update");
    let stored = read(&storage, "weekly").expect("event");
    assert_eq!(stored.details.title, "Retro");
    assert_eq!(stored.details.description, "Notes");
    assert_eq!(stored.time, weekly_time());
    let snapshot = storage.bootstrap().expect("bootstrap");
    assert_eq!(snapshot.calendars.len(), 1);
    assert_eq!(snapshot.calendars[0].color, "teal");
    assert_eq!(snapshot.calendars[0].kind, "local");
    storage
        .apply_operations(&[op(WorkspaceOperation::DeleteCalendarEvent(
            DeleteCalendarEvent {
                id: "weekly".into(),
                at: 4,
            },
        ))])
        .expect("delete");
    assert!(read(&storage, "weekly").is_none());
}

#[test]
fn an_endless_series_ends_on_the_last_day_and_a_single_event_on_its_own() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    let mut endless = weekly_time();
    endless.rrule = Some("FREQ=WEEKLY".into());
    storage
        .apply_operations(&[
            create_calendar(calendar("cal", "Home")),
            create_event(event("endless", "cal", endless)),
            create_event(event("trip", "cal", day_time("2026-12-01", "2026-12-04"))),
            create_event(event("weekly", "cal", weekly_time())),
        ])
        .expect("seed");
    assert_eq!(
        rows(
            &storage,
            "SELECT id || ' ' || first_day || ' ' || last_day FROM calendar_events ORDER BY id"
        ),
        [
            "endless 2026-12-01 9999-12-31",
            "trip 2026-12-01 2026-12-03",
            "weekly 2026-12-01 2027-01-05",
        ]
    );
}

#[test]
fn a_mirrored_series_until_the_end_of_time_is_still_read() {
    use skriuw_domain::{CalendarConnection, MirrorCalendar, MirrorEvent, MirrorPage};
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    storage
        .save_calendar_connection(&CalendarConnection {
            id: "link".into(),
            provider: "ics".into(),
            account: "Team".into(),
            created_at: 1,
            last_synced_at: None,
            last_error: None,
        })
        .expect("connection");
    storage
        .replace_mirror_calendars(
            "link",
            &[MirrorCalendar {
                id: "team".into(),
                connection_id: "link".into(),
                remote_id: "link".into(),
                name: "Team".into(),
                color: "teal".into(),
                access: "reader".into(),
                default_zone: "UTC".into(),
                sync_token: None,
            }],
            2,
        )
        .expect("calendar");
    let mut time = weekly_time();
    time.rrule = Some("FREQ=WEEKLY;UNTIL=99991231T235959Z".into());
    storage
        .apply_mirror_page(&MirrorPage {
            calendar_id: "team".into(),
            full: true,
            events: vec![MirrorEvent {
                event: event("weekly", "team", time),
                remote_id: "weekly".into(),
                remote_etag: None,
            }],
            removed: vec![],
            sync_token: None,
        })
        .expect("page");
    assert_eq!(
        rows(
            &storage,
            "SELECT last_day FROM mirror_calendar_series_bounds"
        ),
        ["9999-12-31"]
    );
    let march = range(&storage, "2027-03-01", "2027-03-15");
    assert_eq!(march.occurrences.len(), 2);
}

#[test]
fn a_master_delete_keeps_its_overrides_as_rows() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[create_event(override_of(
            "child",
            "weekly",
            "2026-12-08T09:00:00",
        ))])
        .expect("override");
    connect(&storage);
    open_gate(&storage);
    storage
        .apply_operations(&[op(WorkspaceOperation::DeleteCalendarEvent(
            DeleteCalendarEvent {
                id: "weekly".into(),
                at: 5,
            },
        ))])
        .expect("delete master");
    assert!(read(&storage, "weekly").is_none());
    assert!(
        read(&storage, "child").is_some(),
        "the override stays as an unreachable row"
    );
}

#[test]
fn a_held_master_takes_its_held_overrides() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[
            create_event(override_of("child", "weekly", "2026-12-08T09:00:00")),
            op(WorkspaceOperation::DeleteCalendarEvent(
                DeleteCalendarEvent {
                    id: "weekly".into(),
                    at: 5,
                },
            )),
        ])
        .expect("delete held master");
    assert!(read(&storage, "child").is_none());
    assert!(rows(&storage, "SELECT entity_id FROM sync_tombstones").is_empty());
}

#[test]
fn a_calendar_delete_hides_events_and_keeps_rows() {
    let storage = connected_open();
    seeded(&storage);
    storage
        .apply_operations(&[op(WorkspaceOperation::DeleteCalendar(DeleteCalendar {
            id: "cal".into(),
            at: 5,
        }))])
        .expect("delete calendar");
    assert!(storage.bootstrap().expect("bootstrap").calendars.is_empty());
    assert!(read(&storage, "weekly").is_some());
    assert_eq!(
        rows(&storage, "SELECT entity_kind FROM sync_tombstones"),
        ["calendar"]
    );
}

#[test]
fn split_moves_only_the_listed_overrides() {
    let storage = connected_open();
    seeded(&storage);
    storage
        .apply_operations(&[
            create_event(override_of("early", "weekly", "2026-12-08T09:00:00")),
            create_event(override_of("late", "weekly", "2026-12-22T09:00:00")),
            create_event(override_of("other", "weekly", "2026-12-29T09:00:00")),
        ])
        .expect("overrides");
    let mut head = weekly_time();
    head.rrule = Some("FREQ=WEEKLY;UNTIL=20261214T235959".into());
    let mut tail = event("tail", "cal", weekly_time());
    tail.split_from = Some(SplitFrom {
        series_id: "weekly".into(),
        at: "2026-12-15T09:00:00".into(),
    });
    storage
        .apply_operations(&[op(WorkspaceOperation::SplitCalendarSeries(
            SplitCalendarSeries {
                id: "weekly".into(),
                head: Box::new(head.clone()),
                tail: Box::new(tail),
                moved: vec!["late".into()],
                at: 6,
            },
        ))])
        .expect("split");
    assert_eq!(read(&storage, "weekly").expect("head").time, head);
    assert_eq!(
        read(&storage, "late").expect("late").series_id.as_deref(),
        Some("tail")
    );
    assert_eq!(
        read(&storage, "other").expect("other").series_id.as_deref(),
        Some("weekly")
    );
    assert_eq!(
        read(&storage, "early").expect("early").series_id.as_deref(),
        Some("weekly")
    );
    assert_eq!(
        read(&storage, "tail").expect("tail").split_from,
        Some(SplitFrom {
            series_id: "weekly".into(),
            at: "2026-12-15T09:00:00".into()
        })
    );
}

#[test]
fn every_tombstone_kind_is_accepted() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    let connection = storage.lock().expect("lock");
    let transaction = connection.unchecked_transaction().expect("transaction");
    let kinds = [
        "node",
        "tag",
        "person",
        "note_property",
        "property_template",
        "task",
        "prompt",
        "annotation",
        "calendar",
        "calendar_event",
        "calendar_connection",
    ];
    for kind in kinds {
        crate::operations::insert_terminal_tombstone(&transaction, kind, "id-1", "", None)
            .expect("tombstone");
    }
    let count: i64 = transaction
        .query_row("SELECT COUNT(*) FROM sync_tombstones", [], |row| row.get(0))
        .expect("count");
    assert_eq!(count, kinds.len() as i64);
}

#[test]
fn references_never_fail_a_save() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    storage
        .apply_operations(&[create_note("note-1")])
        .expect("note");
    storage
        .apply_operations(&[op(WorkspaceOperation::SaveDocument {
            note_id: "note-1".into(),
            document_json: json!({"type": "doc", "content": [
                {"type": "paragraph", "content": [
                    {"type": "mention_ref", "attrs": {"kind": "day", "id": "2026-11-30"}},
                    {"type": "mention_ref", "attrs": {"kind": "event", "id": "gone@2026-12-01"}}
                ]}
            ]}),
            markdown: "[[2026-11-30]]".into(),
            word_count: 1,
            expected_revision: 1,
            at: 20,
        })])
        .expect("a mention of a missing event saves");
    let references = storage.bootstrap().expect("bootstrap").calendar_references;
    let shape: Vec<_> = references
        .iter()
        .map(|reference| {
            (
                reference.kind.as_str(),
                reference.target_id.as_str(),
                reference.occurrence.as_str(),
            )
        })
        .collect();
    assert_eq!(
        shape,
        [("day", "2026-11-30", ""), ("event", "gone", "2026-12-01")]
    );
}

#[test]
fn writes_are_refused_while_the_gate_is_locked() {
    let storage = connected_fresh();
    let refused = storage.apply_operations(&[create_calendar(calendar("cal", "Home"))]);
    assert!(
        matches!(&refused, Err(StorageError::InvalidOperation(message)) if message.contains("locked")),
        "{refused:?}"
    );
    assert!(storage.bootstrap().expect("bootstrap").calendars.is_empty());
    open_gate(&storage);
    storage
        .apply_operations(&[create_calendar(calendar("cal", "Home"))])
        .expect("open gate");
    assert_eq!(outbox_types(&storage), ["create_calendar"]);
    storage
        .record_peer_capability(Some(0), None, 20)
        .expect("older peer appears");
    storage
        .apply_operations(&[create_event(event("weekly", "cal", weekly_time()))])
        .expect("the gate never relocks after the first calendar operation");
}

#[test]
fn local_only_writes_are_never_refused_and_marked_held() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[op(rename_event("weekly", "Mine", 3))])
        .expect("edit");
    assert_eq!(held(&storage), ["cal", "weekly"]);
    connect(&storage);
    assert!(outbox_types(&storage).is_empty());
}

#[test]
fn a_new_connection_marks_every_row_held_and_the_open_gate_sends_them_once() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[create_event(override_of(
            "child",
            "weekly",
            "2026-12-08T09:00:00",
        ))])
        .expect("override");
    connect(&storage);
    assert_eq!(held(&storage), ["cal", "child", "weekly"]);
    assert!(outbox_types(&storage).is_empty());
    open_gate(&storage);
    assert_eq!(
        outbox_types(&storage),
        [
            "create_calendar",
            "import_calendar_events",
            "import_calendar_events"
        ]
    );
    assert!(held(&storage).is_empty());
    open_gate(&storage);
    assert_eq!(
        outbox_types(&storage).len(),
        3,
        "a second opening enqueues nothing"
    );
}

#[test]
fn an_edit_of_a_held_row_is_not_enqueued() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    connect(&storage);
    storage
        .apply_operations(&[op(rename_event("weekly", "Edited while held", 3))])
        .expect("edit");
    assert!(outbox_types(&storage).is_empty());
    assert_eq!(
        read(&storage, "weekly").expect("event").details.title,
        "Edited while held"
    );
}

#[test]
fn the_checkpoint_omits_held_rows_and_the_export_keeps_them() {
    let storage = connected_open();
    storage
        .apply_operations(&[create_calendar(calendar("shared", "Shared"))])
        .expect("sent calendar");
    {
        let connection = storage.lock().expect("lock");
        connection
            .execute(
                "INSERT INTO calendars (id, name, color, default_zone, default_reminders_json, \
                 held, created_at, updated_at) VALUES ('mine', 'Mine', 'red', 'UTC', '[]', 1, 1, 1)",
                [],
            )
            .expect("held calendar");
    }
    let checkpoint = storage.export_checkpoint_archive(5).expect("checkpoint");
    let ids: Vec<_> = checkpoint
        .calendar
        .expect("calendar part")
        .calendars
        .into_iter()
        .map(|calendar| calendar.id)
        .collect();
    assert_eq!(ids, ["shared"]);
    assert_eq!(checkpoint.archive_version, 7);
    let export = storage.export_archive(5).expect("export");
    assert_eq!(export.calendar.expect("calendar part").calendars.len(), 2);
}

#[test]
fn an_archive_without_calendars_is_written_as_version_6() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    storage
        .apply_operations(&[create_note("note-1")])
        .expect("note");
    let archive = storage.export_archive(5).expect("export");
    assert_eq!(archive.archive_version, 6);
    assert!(archive.calendar.is_none());
}

#[test]
fn backup_and_restore_keep_calendars() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[create_event(override_of(
            "child",
            "weekly",
            "2026-12-08T09:00:00",
        ))])
        .expect("override");
    let archive = storage.export_archive(5).expect("export");
    let restored = SqliteWorkspace::open_in_memory().expect("open");
    restored.replace_from_archive(&archive).expect("restore");
    assert_eq!(read(&restored, "weekly"), read(&storage, "weekly"));
    assert_eq!(read(&restored, "child"), read(&storage, "child"));
    assert_eq!(
        restored.export_archive(5).expect("again").calendar,
        archive.calendar
    );
}

#[test]
fn an_archive_below_7_with_calendars_is_rejected() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    let mut archive = storage.export_archive(5).expect("export");
    archive.archive_version = 6;
    assert!(
        SqliteWorkspace::open_in_memory()
            .expect("open")
            .replace_from_archive(&archive)
            .is_err()
    );
}

fn remote_calendar_op(
    id: &str,
    device: &str,
    sequence: u64,
    operation: WorkspaceOperation,
) -> ReplicatedWorkspaceOperation {
    remote(id, device, sequence, sequence, operation)
}

#[test]
fn two_groups_of_one_event_both_survive() {
    let storage = connected_open();
    seeded(&storage);
    let last = push_all(&storage, 1);
    storage
        .apply_operations(&[op(rename_event("weekly", "Local title", 9))])
        .expect("local details");
    let outcome = storage
        .apply_remote_operations(
            &[remote_calendar_op(
                "remote-status",
                "device-2",
                last + 1,
                cancel_event("weekly", 8),
            )],
            30,
        )
        .expect("remote status");
    assert!(
        matches!(outcome[..], [RemoteSyncApplyOutcome::Applied(_)]),
        "{outcome:?}"
    );
    let stored = read(&storage, "weekly").expect("event");
    assert_eq!(stored.details.title, "Local title");
    assert_eq!(stored.status.status, EventStatus::Cancelled);
}

#[test]
fn the_same_group_takes_the_greater_sequence() {
    let storage = connected_open();
    seeded(&storage);
    let last = push_all(&storage, 1);
    storage
        .apply_operations(&[op(rename_event("weekly", "Local title", 9))])
        .expect("local details");
    let concurrent = storage
        .apply_remote_operations(
            &[remote_calendar_op(
                "remote-old",
                "device-2",
                last + 1,
                rename_event("weekly", "Theirs", 7),
            )],
            30,
        )
        .expect("concurrent remote");
    assert!(
        matches!(concurrent[..], [RemoteSyncApplyOutcome::Superseded { .. }]),
        "{concurrent:?}"
    );
    let pushed = push_all(&storage, last + 2);
    storage
        .apply_remote_operations(
            &[remote_calendar_op(
                "remote-new",
                "device-2",
                pushed + 1,
                rename_event("weekly", "Newer", 8),
            )],
            31,
        )
        .expect("newer remote");
    assert_eq!(
        read(&storage, "weekly").expect("event").details.title,
        "Newer"
    );
}

#[test]
fn a_pending_create_adopts_the_remote_record() {
    let storage = connected_open();
    storage
        .apply_operations(&[create_calendar(calendar("cal", "Mine"))])
        .expect("local create");
    let outcome = storage
        .apply_remote_operations(
            &[remote_calendar_op(
                "remote-create",
                "device-2",
                1,
                WorkspaceOperation::CreateCalendar(CreateCalendar {
                    calendar: calendar("cal", "Theirs"),
                }),
            )],
            30,
        )
        .expect("remote create");
    assert!(
        matches!(outcome[..], [RemoteSyncApplyOutcome::Applied(_)]),
        "{outcome:?}"
    );
    assert_eq!(
        storage.bootstrap().expect("bootstrap").calendars[0].name,
        "Theirs"
    );
}

#[test]
fn a_delete_beats_a_concurrent_update_in_either_order() {
    for delete_first in [true, false] {
        let storage = connected_open();
        seeded(&storage);
        let last = push_all(&storage, 1);
        let delete = remote_calendar_op(
            "remote-delete",
            "device-2",
            last + 1,
            WorkspaceOperation::DeleteCalendarEvent(DeleteCalendarEvent {
                id: "weekly".into(),
                at: 9,
            }),
        );
        let update = remote_calendar_op(
            "remote-update",
            "device-3",
            last + 2,
            rename_event("weekly", "Late", 9),
        );
        let ordered = if delete_first {
            vec![delete, update]
        } else {
            let mut update = update;
            update.server_sequence = last + 1;
            let mut delete = delete;
            delete.server_sequence = last + 2;
            vec![update, delete]
        };
        storage
            .apply_remote_operations(&ordered, 30)
            .expect("apply");
        assert!(
            read(&storage, "weekly").is_none(),
            "delete first: {delete_first}"
        );
    }
}

#[test]
fn an_import_skips_existing_and_tombstoned_events() {
    let storage = connected_open();
    seeded(&storage);
    let last = push_all(&storage, 1);
    storage
        .apply_remote_operations(
            &[remote_calendar_op(
                "remote-delete",
                "device-2",
                last + 1,
                WorkspaceOperation::DeleteCalendarEvent(DeleteCalendarEvent {
                    id: "weekly".into(),
                    at: 9,
                }),
            )],
            30,
        )
        .expect("delete");
    let mut changed = event("weekly", "cal", weekly_time());
    changed.details.title = "Resurrected".into();
    let fresh = event("fresh", "cal", day_time("2026-12-02", "2026-12-03"));
    storage
        .apply_remote_operations(
            &[remote_calendar_op(
                "remote-import",
                "device-2",
                last + 2,
                WorkspaceOperation::ImportCalendarEvents(ImportCalendarEvents {
                    calendar_id: "cal".into(),
                    events: vec![changed, fresh.clone()],
                }),
            )],
            31,
        )
        .expect("import");
    assert!(read(&storage, "weekly").is_none());
    assert_eq!(read(&storage, "fresh"), Some(fresh));
}

#[test]
fn a_late_move_out_of_a_deleted_calendar_lands() {
    let storage = connected_open();
    seeded(&storage);
    storage
        .apply_operations(&[create_calendar(calendar("work", "Work"))])
        .expect("second calendar");
    let last = push_all(&storage, 1);
    storage
        .apply_remote_operations(
            &[
                remote_calendar_op(
                    "remote-delete",
                    "device-2",
                    last + 1,
                    WorkspaceOperation::DeleteCalendar(DeleteCalendar {
                        id: "cal".into(),
                        at: 9,
                    }),
                ),
                remote_calendar_op(
                    "remote-move",
                    "device-3",
                    last + 2,
                    WorkspaceOperation::UpdateCalendarEvent(UpdateCalendarEvent {
                        id: "weekly".into(),
                        change: Box::new(CalendarEventChange::Calendar {
                            calendar_id: "work".into(),
                        }),
                        at: 9,
                    }),
                ),
            ],
            30,
        )
        .expect("apply");
    assert_eq!(read(&storage, "weekly").expect("event").calendar_id, "work");
}

fn range(storage: &SqliteWorkspace, from: &str, to: &str) -> skriuw_domain::CalendarRange {
    storage
        .read_calendar_range(from, to, "Europe/Amsterdam")
        .expect("range")
}

fn keys(range: &skriuw_domain::CalendarRange) -> Vec<String> {
    range
        .occurrences
        .iter()
        .map(|occurrence| occurrence.key.clone())
        .collect()
}

fn timed(day: &str, from: &str, to: &str) -> CalendarEventTime {
    serde_json::from_value(json!({
        "start": { "kind": "zoned", "local": format!("{day}T{from}:00"), "tz": "Europe/Amsterdam" },
        "end": { "kind": "zoned", "local": format!("{day}T{to}:00"), "tz": "Europe/Amsterdam" },
        "rrule": null, "rdates": [], "exdates": []
    }))
    .expect("time")
}

#[test]
fn a_range_shows_singles_and_every_date_of_a_series_inside_it() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[
            create_event(event("party", "cal", day_time("2026-12-24", "2026-12-26"))),
            create_event(event("later", "cal", day_time("2027-02-01", "2027-02-02"))),
        ])
        .expect("events");
    let december = range(&storage, "2026-12-01", "2027-01-01");
    assert_eq!(
        keys(&december),
        [
            "weekly@2026-12-01T09:00:00",
            "weekly@2026-12-08T09:00:00",
            "weekly@2026-12-15T09:00:00",
            "weekly@2026-12-22T09:00:00",
            "party",
            "weekly@2026-12-29T09:00:00",
        ]
    );
    assert!(december.occurrences[0].recurring);
    assert!(!december.occurrences[4].recurring);
    assert_eq!(december.calendars.len(), 1);
    assert_eq!(
        keys(&range(&storage, "2027-01-01", "2027-02-01")),
        ["weekly@2027-01-05T09:00:00"]
    );
}

#[test]
fn overrides_move_and_cancel_their_date_and_keep_its_key() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    let mut moved = override_of("moved", "weekly", "2026-12-08T09:00:00");
    moved.time = timed("2026-12-09", "14:00", "15:00");
    moved.details.title = "Moved".into();
    let mut away = override_of("away", "weekly", "2026-12-29T09:00:00");
    away.time = timed("2027-01-02", "09:00", "10:00");
    let mut cancelled = override_of("cancelled", "weekly", "2026-12-15T09:00:00");
    cancelled.status.status = EventStatus::Cancelled;
    storage
        .apply_operations(&[
            create_event(moved),
            create_event(away),
            create_event(cancelled),
        ])
        .expect("overrides");
    let december = range(&storage, "2026-12-01", "2027-01-01");
    assert_eq!(
        keys(&december),
        [
            "weekly@2026-12-01T09:00:00",
            "weekly@2026-12-08T09:00:00",
            "weekly@2026-12-22T09:00:00",
        ]
    );
    let moved = &december.occurrences[1];
    assert_eq!(moved.event_id, "moved");
    assert_eq!(moved.title, "Moved");
    assert_eq!(moved.series_id.as_deref(), Some("weekly"));
    let january = range(&storage, "2027-01-01", "2027-02-01");
    assert_eq!(
        keys(&january),
        ["weekly@2026-12-29T09:00:00", "weekly@2027-01-05T09:00:00"]
    );
    assert!(january.occurrences[0].recurring);
}

#[test]
fn a_split_series_shows_every_date_once() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    let mut head = weekly_time();
    head.rrule = Some("FREQ=WEEKLY".into());
    head.start = serde_json::from_value(
        json!({ "kind": "zoned", "local": "2026-12-01T08:00:00", "tz": "Europe/Amsterdam" }),
    )
    .expect("start");
    head.end = serde_json::from_value(
        json!({ "kind": "zoned", "local": "2026-12-01T09:00:00", "tz": "Europe/Amsterdam" }),
    )
    .expect("end");
    let mut tail = event("tail", "cal", weekly_time());
    tail.time.start = serde_json::from_value(
        json!({ "kind": "zoned", "local": "2026-12-15T09:00:00", "tz": "Europe/Amsterdam" }),
    )
    .expect("start");
    tail.time.end = serde_json::from_value(
        json!({ "kind": "zoned", "local": "2026-12-15T10:00:00", "tz": "Europe/Amsterdam" }),
    )
    .expect("end");
    tail.time.rrule = Some("FREQ=WEEKLY;COUNT=3".into());
    tail.split_from = Some(SplitFrom {
        series_id: "weekly".into(),
        at: "2026-12-15T09:00:00".into(),
    });
    let mut cancelled = override_of("gone", "weekly", "2026-12-22T09:00:00");
    cancelled.status.status = EventStatus::Cancelled;
    let mut until = weekly_time();
    until.rrule = Some("FREQ=WEEKLY;UNTIL=20261214T235959".into());
    storage
        .apply_operations(&[op(WorkspaceOperation::SplitCalendarSeries(
            SplitCalendarSeries {
                id: "weekly".into(),
                head: Box::new(until),
                tail: Box::new(tail),
                moved: vec![],
                at: 4,
            },
        ))])
        .expect("split");
    storage
        .apply_operations(&[
            create_event(cancelled),
            op(WorkspaceOperation::UpdateCalendarEvent(
                UpdateCalendarEvent {
                    id: "weekly".into(),
                    change: Box::new(CalendarEventChange::Time { time: head }),
                    at: 5,
                },
            )),
        ])
        .expect("edit head");
    assert_eq!(
        keys(&range(&storage, "2026-12-01", "2027-01-01")),
        [
            "weekly@2026-12-01T08:00:00",
            "weekly@2026-12-08T08:00:00",
            "tail@2026-12-15T09:00:00",
            "tail@2026-12-29T09:00:00",
        ]
    );
    storage
        .apply_operations(&[op(WorkspaceOperation::DeleteCalendarEvent(
            DeleteCalendarEvent {
                id: "tail".into(),
                at: 6,
            },
        ))])
        .expect("delete tail");
    assert_eq!(
        range(&storage, "2026-12-01", "2027-01-01")
            .occurrences
            .len(),
        5
    );
}

#[test]
fn a_deleted_calendar_or_master_shows_nothing() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[
            create_calendar(calendar("work", "Work")),
            create_event(event(
                "review",
                "work",
                day_time("2026-12-03", "2026-12-04"),
            )),
            create_event(override_of("moved", "weekly", "2026-12-08T09:00:00")),
            op(WorkspaceOperation::DeleteCalendar(DeleteCalendar {
                id: "work".into(),
                at: 3,
            })),
            op(WorkspaceOperation::DeleteCalendarEvent(
                DeleteCalendarEvent {
                    id: "weekly".into(),
                    at: 3,
                },
            )),
        ])
        .expect("deletes");
    let december = range(&storage, "2026-12-01", "2027-01-01");
    assert!(december.occurrences.is_empty());
    assert_eq!(december.calendars.len(), 1);
}

#[test]
fn an_unreadable_rule_is_a_problem_and_bad_ranges_are_refused() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .lock()
        .expect("lock")
        .execute(
            "UPDATE calendar_events SET rrule = 'FREQ=NEVER' WHERE id = 'weekly'",
            [],
        )
        .expect("corrupt");
    let december = range(&storage, "2026-12-01", "2027-01-01");
    assert!(december.occurrences.is_empty());
    assert_eq!(december.problems.len(), 1);
    assert_eq!(december.problems[0].event_id, "weekly");
    assert!(
        storage
            .read_calendar_range("2026-01-01", "2027-03-01", "UTC")
            .is_err()
    );
    assert!(
        storage
            .read_calendar_range("2026-12-01", "2027-01-01", "Mars/Olympus")
            .is_err()
    );
    assert!(
        storage
            .read_calendar_range("2026-12-01", "2026-12-01", "UTC")
            .is_err()
    );
}

#[test]
fn the_detail_lists_the_overrides_of_a_series() {
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .apply_operations(&[create_event(override_of(
            "moved",
            "weekly",
            "2026-12-08T09:00:00",
        ))])
        .expect("override");
    let detail = storage
        .read_calendar_event("weekly")
        .expect("detail")
        .expect("found");
    assert_eq!(detail.event.id, "weekly");
    assert_eq!(detail.overrides.len(), 1);
    assert!(
        storage
            .read_calendar_event("missing")
            .expect("read")
            .is_none()
    );
}

#[test]
fn a_connected_calendar_reads_with_local_ones_and_never_leaves_the_device() {
    use skriuw_domain::{CalendarConnection, MirrorCalendar, MirrorEvent, MirrorPage};
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .save_calendar_connection(&CalendarConnection {
            id: "acct".into(),
            provider: "google".into(),
            account: "me@example.com".into(),
            created_at: 1,
            last_synced_at: None,
            last_error: None,
        })
        .expect("connection");
    let shared = MirrorCalendar {
        id: "gc1".into(),
        connection_id: "acct".into(),
        remote_id: "team@group.calendar.google.com".into(),
        name: "Team".into(),
        color: "green".into(),
        access: "reader".into(),
        default_zone: "Europe/Amsterdam".into(),
        sync_token: None,
    };
    storage
        .replace_mirror_calendars("acct", std::slice::from_ref(&shared), 2)
        .expect("calendars");
    let mut review = event("gc1-r1", "gc1", day_time("2026-12-03", "2026-12-04"));
    review.uid = "r1".into();
    storage
        .apply_mirror_page(&MirrorPage {
            calendar_id: "gc1".into(),
            full: true,
            events: vec![MirrorEvent {
                event: review,
                remote_id: "r1".into(),
                remote_etag: Some("\"7\"".into()),
            }],
            removed: vec![],
            sync_token: Some("token-1".into()),
        })
        .expect("page");
    let december = range(&storage, "2026-12-01", "2027-01-01");
    let found = december
        .occurrences
        .iter()
        .find(|occurrence| occurrence.key == "gc1-r1")
        .expect("google event");
    assert!(!found.editable);
    assert!(
        december
            .calendars
            .iter()
            .any(|calendar| calendar.kind == "google")
    );
    assert_eq!(
        storage.mirror_calendars("acct").expect("list")[0]
            .sync_token
            .as_deref(),
        Some("token-1")
    );
    storage
        .replace_mirror_calendars("acct", &[shared], 3)
        .expect("same calendars again");
    assert_eq!(
        storage.mirror_calendars("acct").expect("list")[0]
            .sync_token
            .as_deref(),
        Some("token-1")
    );
    assert!(storage.mirror_event_ref("gc1-r1").expect("ref").is_some());
    assert_eq!(
        storage
            .mirror_event_ref("gc1-r1")
            .expect("ref")
            .expect("found")
            .remote_id,
        "r1"
    );
    let archive = storage.export_archive(9).expect("export");
    assert!(
        archive
            .calendar
            .as_ref()
            .is_none_or(|calendar| calendar.events.iter().all(|event| event.id != "gc1-r1"))
    );
    storage
        .apply_mirror_page(&MirrorPage {
            calendar_id: "gc1".into(),
            full: false,
            events: vec![],
            removed: vec!["r1".into()],
            sync_token: Some("token-2".into()),
        })
        .expect("removal");
    assert!(
        range(&storage, "2026-12-01", "2027-01-01")
            .occurrences
            .iter()
            .all(|occurrence| occurrence.key != "gc1-r1")
    );
    let empty = MirrorPage {
        calendar_id: "gc1".into(),
        full: true,
        events: vec![],
        removed: vec![],
        sync_token: None,
    };
    let mut lunch = event("gc1-r2", "gc1", day_time("2026-12-05", "2026-12-06"));
    lunch.uid = "r2".into();
    storage
        .apply_mirror_page(&MirrorPage {
            events: vec![MirrorEvent {
                event: lunch,
                remote_id: "r2".into(),
                remote_etag: None,
            }],
            sync_token: Some("token-3".into()),
            ..empty.clone()
        })
        .expect("page");
    storage.apply_mirror_page(&empty).expect("empty page");
    assert!(storage.mirror_event_ref("gc1-r2").expect("ref").is_none());
    assert_eq!(
        storage.mirror_calendars("acct").expect("list")[0].sync_token,
        None
    );
    storage
        .delete_calendar_connection("acct")
        .expect("disconnect");
    assert!(storage.mirror_calendars("acct").expect("list").is_empty());
}

#[test]
fn a_connected_calendar_reads_with_the_kind_of_its_account() {
    use skriuw_domain::{CalendarConnection, MirrorCalendar};
    let storage = SqliteWorkspace::open_in_memory().expect("open");
    seeded(&storage);
    storage
        .save_calendar_connection(&CalendarConnection {
            id: "work".into(),
            provider: "outlook".into(),
            account: "me@outlook.com".into(),
            created_at: 1,
            last_synced_at: None,
            last_error: None,
        })
        .expect("connection");
    storage
        .replace_mirror_calendars(
            "work",
            &[MirrorCalendar {
                id: "oc1".into(),
                connection_id: "work".into(),
                remote_id: "AAMkAD=".into(),
                name: "Calendar".into(),
                color: "blue".into(),
                access: "owner".into(),
                default_zone: "UTC".into(),
                sync_token: None,
            }],
            2,
        )
        .expect("calendars");
    let calendars = range(&storage, "2026-12-01", "2027-01-01").calendars;
    let outlook = calendars
        .iter()
        .find(|calendar| calendar.id == "oc1")
        .expect("outlook calendar");
    assert_eq!(outlook.kind, "outlook");
}
