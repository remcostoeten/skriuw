#![allow(dead_code)]

use std::sync::Arc;

use skriuw_ical::{Document, EditOptions, Limits, Projection, Stamp, parse, project};
use skriuw_recurrence::{DateKey, EventTime, LocalDateTime};

pub const NOW: i64 = 1_796_000_000_000;

pub fn calendar(lines: &[&str]) -> Vec<u8> {
    let mut text = String::from("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//Test//EN\r\n");
    for line in lines {
        text.push_str(line);
        text.push_str("\r\n");
    }
    text.push_str("END:VCALENDAR\r\n");
    text.into_bytes()
}

pub fn read(bytes: &[u8]) -> Document {
    parse(bytes, &Limits::default()).expect("parses")
}

pub fn projections(document: &Document, callers: &[&str]) -> Vec<Projection> {
    document
        .events()
        .filter_map(|event| project(&event, callers))
        .collect()
}

pub fn only(document: &Document) -> Projection {
    let mut all = projections(document, &[]);
    assert_eq!(all.len(), 1, "{all:?}");
    all.remove(0)
}

pub fn stamp() -> Stamp {
    Stamp::at(NOW)
}

pub fn owner() -> EditOptions {
    EditOptions {
        callers: vec!["me@example.com".into()],
        allow_reset: false,
    }
}

pub fn date(key: &str) -> EventTime {
    EventTime::Date {
        date: DateKey::parse(key).expect("date"),
    }
}

pub fn floating(key: &str) -> EventTime {
    EventTime::Floating {
        local: LocalDateTime::parse(key).expect("local"),
    }
}

pub fn zoned(key: &str, tz: &str) -> EventTime {
    EventTime::Zoned {
        local: LocalDateTime::parse(key).expect("local"),
        tz: Arc::from(tz),
    }
}

pub fn utc(key: &str) -> EventTime {
    EventTime::Utc {
        local: LocalDateTime::parse(key).expect("local"),
    }
}

pub fn text(bytes: &[u8]) -> String {
    String::from_utf8(bytes.to_vec()).expect("utf-8")
}

pub fn lines(bytes: &[u8]) -> Vec<String> {
    text(bytes).split("\r\n").map(str::to_owned).collect()
}
