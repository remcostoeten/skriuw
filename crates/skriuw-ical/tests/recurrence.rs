use crate::common;

use common::{calendar, date, lines, owner, projections, read, stamp, text, zoned};
use skriuw_ical::{
    Document, EditError, EditOptions, EventChange, EventTarget, Projection, TimeChange, Unsupported,
};
use skriuw_recurrence::{DateKey, ExpandOutcome, Limits, Series, Window, expand};

const SERIES: [&str; 6] = [
    "BEGIN:VEVENT",
    "UID:s",
    "DTSTART;TZID=Europe/Amsterdam:20261201T090000",
    "DTEND;TZID=Europe/Amsterdam:20261201T100000",
    "RRULE:FREQ=WEEKLY;COUNT=6",
    "SUMMARY:Weekly",
];

fn series(extra: &[&str], after: &[&str]) -> Vec<u8> {
    let mut all: Vec<&str> = SERIES.to_vec();
    all.extend_from_slice(extra);
    all.push("END:VEVENT");
    all.extend_from_slice(after);
    calendar(&all)
}

fn master(document: &Document) -> Projection {
    projections(document, &[])
        .into_iter()
        .find(|event| event.original_start.is_none())
        .expect("master")
}

fn keys(event: &Projection) -> Vec<String> {
    let range = Window {
        from: DateKey::parse("2026-01-01").expect("from"),
        to: DateKey::parse("2028-01-01").expect("to"),
    };
    let series = Series {
        start: &event.start,
        end: &event.end,
        rrule: event.rrule.as_deref(),
        rdates: &event.rdates,
        exdates: &event.exdates,
    };
    match expand(&series, &range, "UTC", &Limits::default()).expect("expands") {
        ExpandOutcome::Complete(found) => found
            .into_iter()
            .map(|item| item.key.as_str().to_owned())
            .collect(),
        other => panic!("{other:?}"),
    }
}

fn master_target() -> EventTarget {
    EventTarget {
        uid: "s".into(),
        original_start: None,
    }
}

const OVERRIDE: [&str; 6] = [
    "BEGIN:VEVENT",
    "UID:s",
    "RECURRENCE-ID;TZID=Europe/Amsterdam:20261208T090000",
    "DTSTART;TZID=Europe/Amsterdam:20261208T140000",
    "DTEND;TZID=Europe/Amsterdam:20261208T150000",
    "END:VEVENT",
];

#[test]
fn override_moved_instance() {
    let document = read(&series(&[], &OVERRIDE));
    let all = projections(&document, &[]);
    assert_eq!(all.len(), 2);
    let moved = &all[1];
    assert_eq!(moved.original_start.as_deref(), Some("2026-12-08T09:00:00"));
    assert_eq!(
        moved.start,
        zoned("2026-12-08T14:00:00", "Europe/Amsterdam")
    );
    assert!(moved.rrule.is_none());
}

#[test]
fn override_before_master_in_file() {
    let mut all: Vec<&str> = OVERRIDE.to_vec();
    all.extend_from_slice(&SERIES);
    all.push("END:VEVENT");
    let document = read(&calendar(&all));
    let found = projections(&document, &[]);
    assert_eq!(
        found[0].original_start.as_deref(),
        Some("2026-12-08T09:00:00")
    );
    assert_eq!(master(&document).uid, "s");
    assert_eq!(keys(&master(&document)).len(), 6);
}

#[test]
fn override_orphan_without_master() {
    let document = read(&calendar(&OVERRIDE));
    let found = projections(&document, &[]);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].uid, "s");
    assert_eq!(
        found[0].original_start.as_deref(),
        Some("2026-12-08T09:00:00")
    );
}

#[test]
fn exdate_date_vs_datetime_mismatch() {
    let document = read(&series(
        &["EXDATE;VALUE=DATE:20261208", "EXDATE:20261215T080000Z"],
        &[],
    ));
    let event = master(&document);
    assert_eq!(
        event.exdates,
        ["2026-12-08T09:00:00", "2026-12-15T09:00:00"]
    );
    assert_eq!(
        keys(&event),
        [
            "2026-12-01T09:00:00",
            "2026-12-22T09:00:00",
            "2026-12-29T09:00:00",
            "2027-01-05T09:00:00",
        ]
    );
}

#[test]
fn rdate_equals_rrule_instance_once() {
    let document = read(&series(
        &["RDATE;TZID=Europe/Amsterdam:20261208T090000,20261209T090000"],
        &[],
    ));
    let found = keys(&master(&document));
    assert_eq!(found.len(), 7);
    assert_eq!(
        found
            .iter()
            .filter(|key| *key == "2026-12-08T09:00:00")
            .count(),
        1
    );
}

#[test]
fn count_with_exdate_not_extended() {
    let document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:c",
        "DTSTART;VALUE=DATE:20261201",
        "DTEND;VALUE=DATE:20261202",
        "RRULE:FREQ=DAILY;COUNT=3",
        "EXDATE;VALUE=DATE:20261202",
        "END:VEVENT",
    ]));
    assert_eq!(keys(&master(&document)), ["2026-12-01", "2026-12-03"]);
}

#[test]
fn until_utc_boundary_inclusive() {
    let document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:u",
        "DTSTART;TZID=Europe/Amsterdam:20261201T090000",
        "DTEND;TZID=Europe/Amsterdam:20261201T100000",
        "RRULE:FREQ=DAILY;UNTIL=20261203T080000Z",
        "END:VEVENT",
    ]));
    assert_eq!(keys(&master(&document)).len(), 3);
}

#[test]
fn this_and_following_split_keeps_past_overrides() {
    let bytes = series(
        &[],
        &[
            "BEGIN:VEVENT",
            "UID:s",
            "RECURRENCE-ID;RANGE=THISANDFUTURE;TZID=Europe/Amsterdam:20261215T090000",
            "DTSTART;TZID=Europe/Amsterdam:20261215T110000",
            "DTEND;TZID=Europe/Amsterdam:20261215T120000",
            "END:VEVENT",
        ],
    );
    let mut document = read(&bytes);
    let future = projections(&document, &[]).remove(1);
    assert!(future.unsupported.contains(&Unsupported::ThisAndFuture));
    let target = EventTarget {
        uid: "s".into(),
        original_start: Some("2026-12-15T09:00:00".into()),
    };
    let moved = EventChange {
        time: Some(TimeChange {
            start: zoned("2026-12-15T12:00:00", "Europe/Amsterdam"),
            end: zoned("2026-12-15T13:00:00", "Europe/Amsterdam"),
            rrule: None,
        }),
        ..EventChange::default()
    };
    assert_eq!(
        document.edit(&target, &moved, &owner(), &stamp()),
        Err(EditError::TimeNotEditable)
    );
    assert_eq!(document.write(), bytes);
}

#[test]
fn series_start_moved_overrides_rekeyed() {
    let mut document = read(&series(
        &["EXDATE;TZID=Europe/Amsterdam:20261215T090000"],
        &OVERRIDE,
    ));
    let before = keys(&master(&document));
    let change = EventChange {
        time: Some(TimeChange {
            start: zoned("2026-12-01T10:30:00", "Europe/Amsterdam"),
            end: zoned("2026-12-01T11:30:00", "Europe/Amsterdam"),
            rrule: None,
        }),
        ..EventChange::default()
    };
    document
        .edit(&master_target(), &change, &owner(), &stamp())
        .expect("moves");
    let after = keys(&master(&document));
    assert_eq!(after.len(), before.len());
    for (old, new) in before.iter().zip(&after) {
        assert_eq!(&old[..11], &new[..11]);
        assert_eq!(&new[11..], "10:30:00");
    }
    let written = lines(&document.write());
    assert!(written.contains(&"EXDATE;TZID=Europe/Amsterdam:20261215T103000".to_owned()));
    assert!(written.contains(&"RECURRENCE-ID;TZID=Europe/Amsterdam:20261208T103000".to_owned()));
    assert_eq!(
        written
            .iter()
            .filter(|line| line.starts_with("EXDATE"))
            .count(),
        1
    );
    let moved = projections(&document, &[]).remove(1);
    assert_eq!(moved.original_start.as_deref(), Some("2026-12-08T10:30:00"));
    assert_eq!(
        moved.start,
        zoned("2026-12-08T14:00:00", "Europe/Amsterdam")
    );
    let event = master(&document);
    assert_eq!(event.sequence, 1);
}

#[test]
fn changing_the_kind_of_time_needs_a_reset() {
    let bytes = series(&["EXDATE;TZID=Europe/Amsterdam:20261215T090000"], &OVERRIDE);
    let mut document = read(&bytes);
    let change = EventChange {
        time: Some(TimeChange {
            start: date("2026-12-01"),
            end: date("2026-12-02"),
            rrule: None,
        }),
        ..EventChange::default()
    };
    assert_eq!(
        document.edit(&master_target(), &change, &owner(), &stamp()),
        Err(EditError::ResetRequired)
    );
    assert_eq!(document.write(), bytes);
    let reset = EditOptions {
        allow_reset: true,
        ..owner()
    };
    document
        .edit(&master_target(), &change, &reset, &stamp())
        .expect("resets");
    let all = projections(&document, &[]);
    assert_eq!(all.len(), 1);
    assert!(all[0].exdates.is_empty());
    assert_eq!(keys(&all[0]).len(), 6);
    assert_eq!(keys(&all[0])[0], "2026-12-01");
}

#[test]
fn add_override_writes_a_recurrence_id_in_the_master_frame() {
    let mut document = read(&series(&[], &[]));
    let change = EventChange {
        title: Some("Moved once".into()),
        time: Some(TimeChange {
            start: zoned("2026-12-22T15:00:00", "Europe/Amsterdam"),
            end: zoned("2026-12-22T16:00:00", "Europe/Amsterdam"),
            rrule: None,
        }),
        ..EventChange::default()
    };
    document
        .add_override("s", "2026-12-22T09:00:00", &change, &owner(), &stamp())
        .expect("adds");
    let all = projections(&document, &[]);
    assert_eq!(all.len(), 2);
    let added = &all[1];
    assert_eq!(added.original_start.as_deref(), Some("2026-12-22T09:00:00"));
    assert_eq!(added.title, "Moved once");
    assert_eq!(
        added.start,
        zoned("2026-12-22T15:00:00", "Europe/Amsterdam")
    );
    assert!(added.rrule.is_none());
    let written = text(&document.write());
    assert!(written.contains("RECURRENCE-ID;TZID=Europe/Amsterdam:20261222T090000\r\n"));
    assert_eq!(written.matches("RRULE").count(), 1);
    assert_eq!(keys(&master(&document)).len(), 6);
}

#[test]
fn remove_occurrence_drops_its_override_and_adds_an_exdate() {
    let mut document = read(&series(&[], &OVERRIDE));
    document
        .remove_occurrence("s", "2026-12-08T09:00:00", &owner(), &stamp())
        .expect("removes");
    let all = projections(&document, &[]);
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].exdates, ["2026-12-08T09:00:00"]);
    assert_eq!(all[0].sequence, 1);
    assert!(text(&document.write()).contains("EXDATE;TZID=Europe/Amsterdam:20261208T090000\r\n"));
    assert_eq!(keys(&all[0]).len(), 5);
}

#[test]
fn unknown_rules_are_read_but_not_editable() {
    let mut document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:x",
        "DTSTART;VALUE=DATE:20261201",
        "DTEND;VALUE=DATE:20261202",
        "RRULE:FREQ=YEARLY;RSCALE=CHINESE",
        "END:VEVENT",
    ]));
    assert!(master(&document).unsupported.contains(&Unsupported::Rule));
    let change = EventChange {
        time: Some(TimeChange {
            start: date("2026-12-02"),
            end: date("2026-12-03"),
            rrule: None,
        }),
        ..EventChange::default()
    };
    let target = EventTarget {
        uid: "x".into(),
        original_start: None,
    };
    assert_eq!(
        document.edit(&target, &change, &owner(), &stamp()),
        Err(EditError::TimeNotEditable)
    );
}
