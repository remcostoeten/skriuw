use crate::common;

use std::{collections::BTreeMap, fs};

use common::{calendar, owner, read, stamp, zoned};
use skriuw_ical::{
    Document, EditOptions, EventChange, EventTarget, LineId, Status, TimeChange, project,
};

const STAMPS: [&str; 3] = ["DTSTAMP", "LAST-MODIFIED", "SEQUENCE"];

fn properties(document: &Document) -> BTreeMap<(String, Vec<u8>), usize> {
    let mut counts = BTreeMap::new();
    let mut index = 0;
    while let Some(property) = document.property(LineId(index)) {
        let raw = document.raw(LineId(index)).unwrap_or_default().to_vec();
        *counts.entry((property.name.clone(), raw)).or_default() += 1;
        index += 1;
    }
    counts
}

fn changed_names(before: &Document, after: &Document) -> Vec<String> {
    let (old, new) = (properties(before), properties(after));
    let mut names: Vec<String> = old
        .iter()
        .filter(|(key, count)| new.get(*key) != Some(count))
        .chain(
            new.iter()
                .filter(|(key, count)| old.get(*key) != Some(count)),
        )
        .map(|((name, _), _)| name.clone())
        .collect();
    names.sort();
    names.dedup();
    names
}

fn corpus() -> Vec<(String, Vec<u8>)> {
    let directory = concat!(env!("CARGO_MANIFEST_DIR"), "/../../__tests__/fixtures/ical");
    let mut files: Vec<_> = fs::read_dir(directory)
        .expect("corpus")
        .map(|entry| entry.expect("entry").path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "ics"))
        .map(|path| {
            (
                path.file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned(),
                fs::read(&path).expect("file"),
            )
        })
        .collect();
    files.sort();
    files
}

#[test]
fn a_title_edit_changes_only_its_own_spans_in_every_corpus_file() {
    let mut edited = 0;
    for (name, bytes) in corpus() {
        let document = read(&bytes);
        let Some((target, callers)) = document.events().find_map(|event| {
            let projection = project(&event, &[])?;
            let callers: Vec<String> = projection.organizer.clone().into_iter().collect();
            Some((
                EventTarget {
                    uid: projection.uid,
                    original_start: projection.original_start,
                },
                callers,
            ))
        }) else {
            continue;
        };
        let mut copy = document.clone();
        let change = EventChange {
            title: Some("Edited title".into()),
            ..EventChange::default()
        };
        let options = EditOptions {
            callers,
            allow_reset: false,
        };
        copy.edit(&target, &change, &options, &stamp())
            .unwrap_or_else(|error| panic!("{name}: {error}"));
        let mut allowed = vec!["DTSTAMP", "LAST-MODIFIED", "SUMMARY"];
        let missing_end = document
            .events()
            .filter_map(|event| project(&event, &[]))
            .any(|event| {
                event.uid == target.uid
                    && event.original_start == target.original_start
                    && event
                        .unsupported
                        .contains(&skriuw_ical::Unsupported::MissingEnd)
            });
        if missing_end {
            allowed.push("DTEND");
        }
        for changed in changed_names(&document, &copy) {
            assert!(allowed.contains(&changed.as_str()), "{name}: {changed}");
        }
        let untouched = copy.write();
        let reread = read(&untouched);
        assert_eq!(reread.write(), untouched, "{name}");
        edited += 1;
    }
    assert!(edited >= 40, "{edited} files edited");
}

#[test]
fn each_field_owns_its_spans() {
    let bytes = calendar(&[
        "BEGIN:VEVENT",
        "UID:p",
        "DTSTAMP:20261101T000000Z",
        "SEQUENCE:3",
        "DTSTART;TZID=Europe/Amsterdam:20261210T090000",
        "DTEND;TZID=Europe/Amsterdam:20261210T100000",
        "SUMMARY:Plan",
        "LOCATION:Desk",
        "DESCRIPTION;ALTREP=\"cid:part1\":Notes",
        "X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Desk:geo:52.1,4.3",
        "STATUS:CONFIRMED",
        "TRANSP:OPAQUE",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-PT10M",
        "END:VALARM",
        "BEGIN:VALARM",
        "ACTION:EMAIL",
        "TRIGGER:-PT1H",
        "END:VALARM",
        "END:VEVENT",
    ]);
    let target = EventTarget {
        uid: "p".into(),
        original_start: None,
    };
    let cases: [(EventChange, &[&str]); 6] = [
        (
            EventChange {
                location: Some("Room 2".into()),
                ..EventChange::default()
            },
            &["LOCATION"],
        ),
        (
            EventChange {
                description: Some("New notes".into()),
                ..EventChange::default()
            },
            &["DESCRIPTION"],
        ),
        (
            EventChange {
                status: Some(Status::Cancelled),
                ..EventChange::default()
            },
            &["STATUS", "SEQUENCE"],
        ),
        (
            EventChange {
                transparency: Some(skriuw_ical::Transparency::Free),
                ..EventChange::default()
            },
            &["TRANSP"],
        ),
        (
            EventChange {
                reminders: Some(vec![30]),
                ..EventChange::default()
            },
            &["BEGIN", "END", "ACTION", "TRIGGER", "DESCRIPTION"],
        ),
        (
            EventChange {
                time: Some(TimeChange {
                    start: zoned("2026-12-11T09:00:00", "Europe/Amsterdam"),
                    end: zoned("2026-12-11T10:00:00", "Europe/Amsterdam"),
                    rrule: None,
                }),
                ..EventChange::default()
            },
            &[
                "DTSTART",
                "DTEND",
                "SEQUENCE",
                "BEGIN",
                "END",
                "TZID",
                "TZOFFSETFROM",
                "TZOFFSETTO",
                "TZNAME",
            ],
        ),
    ];
    for (change, owned) in cases {
        let before = read(&bytes);
        let mut after = before.clone();
        after
            .edit(&target, &change, &owner(), &stamp())
            .expect("edits");
        for changed in changed_names(&before, &after) {
            assert!(
                owned.contains(&changed.as_str()) || STAMPS[..2].contains(&changed.as_str()),
                "{change:?} touched {changed}"
            );
        }
        let written = String::from_utf8(after.write()).expect("utf-8");
        assert!(
            written.contains("X-APPLE-STRUCTURED-LOCATION;VALUE=URI;X-TITLE=Desk:geo:52.1,4.3\r\n")
        );
        assert!(written.contains("ACTION:EMAIL\r\nTRIGGER:-PT1H\r\n"));
    }
}

#[test]
fn a_new_description_drops_its_stale_altrep() {
    let mut document = read(&calendar(&[
        "BEGIN:VEVENT",
        "UID:p",
        "DTSTART;VALUE=DATE:20261210",
        "DTEND;VALUE=DATE:20261211",
        "DESCRIPTION;ALTREP=\"cid:part1\";LANGUAGE=nl:Oud",
        "END:VEVENT",
    ]));
    let change = EventChange {
        description: Some("Nieuw".into()),
        ..EventChange::default()
    };
    let target = EventTarget {
        uid: "p".into(),
        original_start: None,
    };
    document
        .edit(&target, &change, &owner(), &stamp())
        .expect("edits");
    let written = String::from_utf8(document.write()).expect("utf-8");
    assert!(written.contains("DESCRIPTION;LANGUAGE=nl:Nieuw\r\n"));
}
