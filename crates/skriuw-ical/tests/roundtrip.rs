use std::fs;

use skriuw_ical::{Limits, parse};

fn corpus() -> Vec<(String, Vec<u8>)> {
    let directory = concat!(env!("CARGO_MANIFEST_DIR"), "/../../__tests__/fixtures/ical");
    let mut files: Vec<_> = fs::read_dir(directory)
        .expect("corpus directory")
        .map(|entry| entry.expect("entry").path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "ics"))
        .map(|path| {
            let name = path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned();
            (name, fs::read(&path).expect("file"))
        })
        .collect();
    files.sort();
    files
}

#[test]
fn every_corpus_file_round_trips_byte_for_byte() {
    let files = corpus();
    assert!(files.len() >= 40, "{} files", files.len());
    for (name, bytes) in files {
        let document = parse(&bytes, &Limits::default()).expect(&name);
        assert_eq!(document.write(), bytes, "{name}");
        let again = parse(&document.write(), &Limits::default()).expect(&name);
        assert_eq!(again.write(), bytes, "{name}");
    }
}

#[test]
fn crlf_lf_mixed_input() {
    for variant in [
        "google-export.ics",
        "google-export-lf.ics",
        "google-export-mixed.ics",
    ] {
        let bytes = corpus()
            .into_iter()
            .find(|(name, _)| name == variant)
            .expect(variant)
            .1;
        let document = parse(&bytes, &Limits::default()).expect(variant);
        let calendar = &document.components[0];
        assert_eq!(calendar.name, "VCALENDAR");
        let events: Vec<_> = calendar
            .children
            .iter()
            .filter(|child| child.name == "VEVENT")
            .collect();
        assert_eq!(events.len(), 2, "{variant}");
        let summary = events[0]
            .properties
            .iter()
            .filter_map(|id| document.property(*id))
            .find(|property| property.name == "SUMMARY")
            .expect("summary");
        assert_eq!(summary.value, b"Standup");
    }
}

#[test]
fn unknown_x_props_and_params_byte_equal() {
    let bytes = fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../__tests__/fixtures/ical/outlook.ics"
    ))
    .expect("file");
    let mut document = parse(&bytes, &Limits::default()).expect("outlook");
    let event = &document.components[0].children[1];
    let summary = event
        .properties
        .iter()
        .copied()
        .find(|id| {
            document
                .property(*id)
                .is_some_and(|property| property.name == "SUMMARY")
        })
        .expect("summary");
    document.replace(
        summary,
        skriuw_ical::fold("SUMMARY;LANGUAGE=nl-NL:Kwartaal"),
    );
    let written = document.write();
    let changed: Vec<_> = written
        .split(|byte| *byte == b'\n')
        .zip(bytes.split(|byte| *byte == b'\n'))
        .filter(|(left, right)| left != right)
        .collect();
    assert_eq!(changed.len(), 1);
    assert_eq!(written.len(), bytes.len() - "overleg".len());
}

#[test]
fn apple_structured_location_preserved() {
    let bytes = fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../__tests__/fixtures/ical/icloud.ics"
    ))
    .expect("file");
    let document = parse(&bytes, &Limits::default()).expect("icloud");
    let event = &document.components[0].children[1];
    let location = event
        .properties
        .iter()
        .filter_map(|id| document.property(*id))
        .find(|property| property.name == "X-APPLE-STRUCTURED-LOCATION")
        .expect("structured location");
    assert_eq!(location.value, b"geo:52.358416,4.868654");
    let address = location.param("X-ADDRESS").expect("address");
    assert_eq!(address.values, ["Vondelpark, 1071 AA Amsterdam, Nederland"]);
}

#[test]
fn valarm_unsupported_kinds_preserved() {
    let bytes = fs::read(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../__tests__/fixtures/ical/icloud.ics"
    ))
    .expect("file");
    let document = parse(&bytes, &Limits::default()).expect("icloud");
    let alarms: Vec<_> = document.components[0].children[1]
        .children
        .iter()
        .map(|alarm| alarm.name.as_str())
        .collect();
    assert_eq!(alarms, ["VALARM", "VALARM"]);
    assert_eq!(document.write(), bytes);
}

#[test]
fn event_over_1mb_or_attachment_metadata() {
    let mut text = b"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:big\r\nATTACH;ENCODING=BASE64;VALUE=BINARY:".to_vec();
    for _ in 0..30_000 {
        text.extend_from_slice(
            b"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2\r\n ",
        );
    }
    text.extend_from_slice(b"QQ==\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
    assert!(text.len() > 1024 * 1024);
    let document = parse(&text, &Limits::default()).expect("big event");
    assert_eq!(document.write(), text);
}
