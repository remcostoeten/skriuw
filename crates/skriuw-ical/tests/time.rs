use crate::common;

use common::{calendar, date, floating, lines, only, owner, read, stamp, text, utc, zoned};
use skriuw_ical::{
    EditError, EventChange, EventTarget, NewEvent, Status, TimeChange, Transparency, Unsupported,
    ZoneResolution, new_event, resolve_zone, vtimezone,
};
use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Expanded, Limits, Series, Window, expand, to_utc_ms,
};

fn window(from: &str, to: &str) -> Window {
    Window {
        from: DateKey::parse(from).expect("from"),
        to: DateKey::parse(to).expect("to"),
    }
}

fn occurrences(start: &EventTime, end: &EventTime, range: &Window, viewer: &str) -> Vec<Expanded> {
    let series = Series {
        start,
        end,
        rrule: None,
        rdates: &[],
        exdates: &[],
    };
    match expand(&series, range, viewer, &Limits::default()).expect("expands") {
        ExpandOutcome::Complete(found) => found,
        other => panic!("{other:?}"),
    }
}

fn instant(time: &EventTime) -> i64 {
    to_utc_ms(time, "UTC").expect("resolves").utc_ms()
}

fn target(uid: &str) -> EventTarget {
    EventTarget {
        uid: uid.into(),
        original_start: None,
    }
}

fn plain(uid: &str, start: EventTime, end: EventTime) -> NewEvent {
    NewEvent {
        uid: uid.into(),
        start,
        end,
        rrule: None,
        title: "Plan".into(),
        location: String::new(),
        description: String::new(),
        status: Status::Confirmed,
        transparency: Transparency::Busy,
        reminders: Vec::new(),
    }
}

#[test]
fn all_day_stable_across_viewer_zones() {
    let document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:a",
        "DTSTART;VALUE=DATE:20261201",
        "DTEND;VALUE=DATE:20261202",
        "SUMMARY:Birthday",
        "END:VEVENT",
    ]));
    let event = only(&document);
    assert_eq!(event.start, date("2026-12-01"));
    assert_eq!(event.end, date("2026-12-02"));
    for viewer in [
        "Pacific/Kiritimati",
        "Europe/Amsterdam",
        "Pacific/Pago_Pago",
    ] {
        let found = occurrences(
            &event.start,
            &event.end,
            &window("2026-11-30", "2026-12-03"),
            viewer,
        );
        assert_eq!(found.len(), 1, "{viewer}");
        assert_eq!(found[0].key.as_str(), "2026-12-01", "{viewer}");
    }
}

#[test]
fn all_day_multi_day_exclusive_end() {
    let document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:trip",
        "DTSTART;VALUE=DATE:20261201",
        "DTEND;VALUE=DATE:20261204",
        "END:VEVENT",
    ]));
    let event = only(&document);
    let touches = |from: &str, to: &str| {
        occurrences(&event.start, &event.end, &window(from, to), "UTC").len()
    };
    assert_eq!(touches("2026-12-03", "2026-12-04"), 1);
    assert_eq!(touches("2026-12-04", "2026-12-05"), 0);
}

#[test]
fn floating_event_follows_viewer() {
    let document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:f",
        "DTSTART:20261210T090000",
        "DTEND:20261210T100000",
        "END:VEVENT",
    ]));
    let event = only(&document);
    assert_eq!(event.start, floating("2026-12-10T09:00:00"));
    let range = window("2026-12-09", "2026-12-12");
    let amsterdam = occurrences(&event.start, &event.end, &range, "Europe/Amsterdam");
    let tokyo = occurrences(&event.start, &event.end, &range, "Asia/Tokyo");
    assert_eq!(amsterdam[0].start_utc - tokyo[0].start_utc, 8 * 3_600_000);
}

#[test]
fn utc_and_zoned_starts_project_as_written() {
    let document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:u",
        "DTSTART:20261210T090000Z",
        "DURATION:PT90M",
        "END:VEVENT",
        "BEGIN:VEVENT",
        "UID:z",
        "DTSTART;TZID=/freeassociation.sourceforge.net/Europe/Amsterdam:20261210T090000",
        "DTEND;TZID=/freeassociation.sourceforge.net/Europe/Amsterdam:20261210T100000",
        "END:VEVENT",
    ]));
    let all = common::projections(&document, &[]);
    assert_eq!(all[0].start, utc("2026-12-10T09:00:00"));
    assert_eq!(all[0].end, utc("2026-12-10T10:30:00"));
    assert_eq!(
        all[1].start,
        zoned("2026-12-10T09:00:00", "Europe/Amsterdam")
    );
    assert!(all.iter().all(|event| event.unsupported.is_empty()));
}

#[test]
fn windows_tzid_mapped_original_preserved() {
    let original = "DTSTART;TZID=W. Europe Standard Time:20261210T090000";
    let bytes = calendar(&[
        "BEGIN:VEVENT",
        "UID:w",
        original,
        "DTEND;TZID=W. Europe Standard Time:20261210T100000",
        "SUMMARY:Standup",
        "END:VEVENT",
    ]);
    let mut document = read(&bytes);
    assert_eq!(
        resolve_zone("W. Europe Standard Time"),
        ZoneResolution::Iana("Europe/Berlin".into())
    );
    assert_eq!(
        only(&document).start,
        zoned("2026-12-10T09:00:00", "Europe/Berlin")
    );
    let change = EventChange {
        title: Some("Daily".into()),
        ..EventChange::default()
    };
    document
        .edit(&target("w"), &change, &owner(), &stamp())
        .expect("edits");
    let written = lines(&document.write());
    assert!(written.iter().any(|line| line == original));
    assert!(written.iter().any(|line| line == "SUMMARY:Daily"));
}

#[test]
fn custom_vtimezone_unknown_tzid() {
    let mut document = read(&calendar(&[
        "BEGIN:VTIMEZONE",
        "TZID:Office Time",
        "BEGIN:STANDARD",
        "DTSTART:19700101T000000",
        "TZOFFSETFROM:+0300",
        "TZOFFSETTO:+0300",
        "END:STANDARD",
        "END:VTIMEZONE",
        "BEGIN:VEVENT",
        "UID:c",
        "DTSTART;TZID=Office Time:20261210T090000",
        "DTEND;TZID=Office Time:20261210T100000",
        "END:VEVENT",
    ]));
    let event = only(&document);
    assert_eq!(event.start, floating("2026-12-10T09:00:00"));
    assert!(
        event
            .unsupported
            .contains(&Unsupported::CustomZone("Office Time".into()))
    );
    let moved = EventChange {
        time: Some(TimeChange {
            start: floating("2026-12-10T10:00:00"),
            end: floating("2026-12-10T11:00:00"),
            rrule: None,
        }),
        ..EventChange::default()
    };
    let before = document.write();
    assert_eq!(
        document.edit(&target("c"), &moved, &owner(), &stamp()),
        Err(EditError::TimeNotEditable)
    );
    assert_eq!(document.write(), before);
    let renamed = EventChange {
        title: Some("Renamed".into()),
        ..EventChange::default()
    };
    document
        .edit(&target("c"), &renamed, &owner(), &stamp())
        .expect("title stays editable");
}

#[test]
fn tzdb_update_moves_future_instants_only() {
    let mut document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:t",
        "DTSTART;TZID=Europe/Amsterdam:20300610T090000",
        "DTEND;TZID=Europe/Amsterdam:20300610T100000",
        "END:VEVENT",
    ]));
    let change = EventChange {
        title: Some("Kept as wall time".into()),
        ..EventChange::default()
    };
    document
        .edit(&target("t"), &change, &owner(), &stamp())
        .expect("edits");
    let written = text(&document.write());
    assert!(written.contains("DTSTART;TZID=Europe/Amsterdam:20300610T090000\r\n"));
    assert!(!written.contains("BEGIN:VTIMEZONE"));
}

#[test]
fn missing_dtend_written_with_dtend() {
    let mut document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:m",
        "DTSTART;VALUE=DATE:20261210",
        "SUMMARY:Holiday",
        "END:VEVENT",
    ]));
    let event = only(&document);
    assert_eq!(event.end, date("2026-12-11"));
    assert!(event.unsupported.contains(&Unsupported::MissingEnd));
    let change = EventChange {
        title: Some("Day off".into()),
        ..EventChange::default()
    };
    document
        .edit(&target("m"), &change, &owner(), &stamp())
        .expect("edits");
    assert!(text(&document.write()).contains("DTEND;VALUE=DATE:20261211\r\n"));
    let again = only(&document);
    assert!(again.unsupported.is_empty());
    assert_eq!(again.end, date("2026-12-11"));
}

#[test]
fn dst_gap_0230_new_york() {
    let start = zoned("2026-03-08T02:30:00", "America/New_York");
    assert_eq!(
        instant(&start),
        instant(&utc("2026-03-08T07:30:00")),
        "a time in the gap moves forward"
    );
    let written = lines(&new_event(
        &plain(
            "gap",
            start.clone(),
            zoned("2026-03-08T03:30:00", "America/New_York"),
        ),
        &stamp(),
    ));
    assert!(written.contains(&"DTSTART;TZID=America/New_York:20260308T023000".to_owned()));
    let daylight = written
        .iter()
        .position(|line| line == "DTSTART:20260308T020000")
        .expect("spring change");
    assert_eq!(written[daylight - 1], "BEGIN:DAYLIGHT");
    assert_eq!(written[daylight + 1], "TZOFFSETFROM:-0500");
    assert_eq!(written[daylight + 2], "TZOFFSETTO:-0400");
}

#[test]
fn dst_fold_0130_new_york() {
    let start = zoned("2026-11-01T01:30:00", "America/New_York");
    assert_eq!(
        instant(&start),
        instant(&utc("2026-11-01T05:30:00")),
        "a repeated time takes its first instant"
    );
    let written = lines(&vtimezone("America/New_York", instant(&start)));
    let standard = written
        .iter()
        .position(|line| line == "DTSTART:20261101T020000")
        .expect("autumn change");
    assert_eq!(written[standard - 1], "BEGIN:STANDARD");
    assert_eq!(written[standard + 1], "TZOFFSETFROM:-0400");
    assert_eq!(written[standard + 2], "TZOFFSETTO:-0500");
    assert_eq!(written[standard + 3], "TZNAME:EST");
}

#[test]
fn lord_howe_half_hour_dst() {
    let start = zoned("2026-12-10T09:00:00", "Australia/Lord_Howe");
    let written = text(&vtimezone("Australia/Lord_Howe", instant(&start)));
    assert!(written.contains("TZOFFSETFROM:+1030\r\nTZOFFSETTO:+1100\r\n"));
    assert!(written.contains("TZOFFSETFROM:+1100\r\nTZOFFSETTO:+1030\r\n"));
}

#[test]
fn fixed_offset_zone_gets_one_standard_block() {
    let written = text(&vtimezone(
        "Asia/Tokyo",
        instant(&utc("2026-12-10T00:00:00")),
    ));
    assert_eq!(written.matches("BEGIN:STANDARD").count(), 1);
    assert!(!written.contains("DAYLIGHT"));
    assert!(written.contains("TZOFFSETFROM:+0900\r\nTZOFFSETTO:+0900\r\n"));
}

#[test]
fn new_event_reads_back() {
    let event = NewEvent {
        reminders: vec![10, 0],
        location: "Room; 4, east".into(),
        ..plain(
            "n",
            zoned("2026-12-10T09:00:00", "Europe/Amsterdam"),
            zoned("2026-12-10T10:00:00", "Europe/Amsterdam"),
        )
    };
    let bytes = new_event(&event, &stamp());
    assert!(bytes.ends_with(b"END:VCALENDAR\r\n"));
    let document = read(&bytes);
    assert_eq!(document.write(), bytes);
    let projection = only(&document);
    assert_eq!(projection.start, event.start);
    assert_eq!(projection.end, event.end);
    assert_eq!(projection.location, "Room; 4, east");
    assert_eq!(projection.reminders, [10, 0]);
    assert_eq!(projection.sequence, 0);
    assert_eq!(projection.last_modified, Some(common::NOW / 1_000 * 1_000));
    assert!(text(&bytes).contains("PRODID:-//Skriuw//Skriuw Calendar//EN\r\n"));
    assert_eq!(text(&bytes).matches("BEGIN:VTIMEZONE").count(), 1);
}

#[test]
fn reminders_outside_the_supported_kinds_stay_opaque() {
    let document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:r",
        "DTSTART;VALUE=DATE:20261210",
        "DTEND;VALUE=DATE:20261211",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:PT9H",
        "END:VALARM",
        "BEGIN:VALARM",
        "ACTION:AUDIO",
        "TRIGGER:-PT5M",
        "END:VALARM",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER;RELATED=END:-PT5M",
        "END:VALARM",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER;VALUE=DATE-TIME:20261209T090000Z",
        "END:VALARM",
        "END:VEVENT",
    ]));
    assert_eq!(only(&document).reminders, [-540]);
}
