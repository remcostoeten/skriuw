use crate::common;

use common::{calendar, date, lines, only, owner, read, stamp, text};
use skriuw_ical::{
    EditError, EditOptions, EventChange, EventTarget, NewEvent, Status, Transparency, new_event,
};

const INVITE: [&str; 9] = [
    "BEGIN:VEVENT",
    "UID:i",
    "DTSTART;VALUE=DATE:20261210",
    "DTEND;VALUE=DATE:20261211",
    "SUMMARY:Review",
    "ORGANIZER;CN=Boss:mailto:Boss@Example.com",
    "ATTENDEE;PARTSTAT=ACCEPTED:mailto:me@example.com",
    "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:other@example.com",
    "END:VEVENT",
];

fn target() -> EventTarget {
    EventTarget {
        uid: "i".into(),
        original_start: None,
    }
}

#[test]
fn attendees_never_added_no_invite_sent() {
    let bytes = new_event(
        &NewEvent {
            uid: "n".into(),
            start: date("2026-12-10"),
            end: date("2026-12-11"),
            rrule: None,
            title: "Solo".into(),
            location: String::new(),
            description: String::new(),
            status: Status::Confirmed,
            transparency: Transparency::Free,
            reminders: vec![-540],
        },
        &stamp(),
    );
    let written = text(&bytes);
    assert!(!written.contains("ATTENDEE"));
    assert!(!written.contains("ORGANIZER"));
    assert!(!written.contains("METHOD"));
    assert!(written.contains("TRIGGER:PT540M\r\n"));

    let mut own = INVITE.to_vec();
    own[5] = "ORGANIZER:mailto:me@example.com";
    let mut document = read(&calendar(&own));
    let change = EventChange {
        title: Some("Renamed".into()),
        ..EventChange::default()
    };
    document
        .edit(&target(), &change, &owner(), &stamp())
        .expect("own event edits");
    let after = lines(&document.write());
    let people: Vec<_> = after
        .iter()
        .filter(|line| line.starts_with("ATTENDEE") || line.starts_with("ORGANIZER"))
        .collect();
    assert_eq!(people, [own[5], own[6], own[7]]);
}

#[test]
fn edit_event_organized_by_other_refused() {
    let bytes = calendar(&INVITE);
    let mut document = read(&bytes);
    let event = only(&document);
    assert_eq!(event.organizer.as_deref(), Some("boss@example.com"));
    assert_eq!(event.attendees, ["me@example.com", "other@example.com"]);
    assert!(read(&bytes).events().all(|event| {
        skriuw_ical::project(&event, &["boss@example.com"])
            .is_some_and(|projection| !projection.organized_by_other)
    }));
    assert!(event.organized_by_other);

    let change = EventChange {
        title: Some("Mine now".into()),
        ..EventChange::default()
    };
    assert_eq!(
        document.edit(&target(), &change, &owner(), &stamp()),
        Err(EditError::NotOrganizer)
    );
    assert_eq!(document.write(), bytes);
    assert_eq!(
        document.remove_occurrence("i", "2026-12-10", &owner(), &stamp()),
        Err(EditError::NotOrganizer)
    );
    assert_eq!(document.write(), bytes);

    let reminders = EventChange {
        reminders: Some(vec![60]),
        ..EventChange::default()
    };
    document
        .edit(&target(), &reminders, &owner(), &stamp())
        .expect("reminders stay mine");
    let after = only(&document);
    assert_eq!(after.reminders, [60]);
    assert_eq!(after.title, "Review");
    assert_eq!(after.sequence, 0);
}

#[test]
fn an_event_without_organizer_belongs_to_whoever_edits() {
    let mut document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:i",
        "DTSTART;VALUE=DATE:20261210",
        "DTEND;VALUE=DATE:20261211",
        "END:VEVENT",
    ]));
    let change = EventChange {
        title: Some("Mine".into()),
        ..EventChange::default()
    };
    document
        .edit(&target(), &change, &EditOptions::default(), &stamp())
        .expect("edits");
    assert_eq!(only(&document).title, "Mine");
}
