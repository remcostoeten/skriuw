use skriuw_recurrence::{EventTime, offset_at, to_utc_ms, transitions};

use crate::{
    projection::{Status, Transparency},
    text::{escape_text, fold},
    value::{compact, key_seconds, local_from_ms},
};

const YEAR_MS: i64 = 365 * 24 * 60 * 60 * 1_000;

/// What writing needs from outside: the time and the product id. No clock.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Stamp {
    pub now_utc: i64,
    pub product: String,
}

impl Stamp {
    pub const PRODUCT: &str = "-//Skriuw//Skriuw Calendar//EN";

    #[must_use]
    pub fn at(now_utc: i64) -> Self {
        Self {
            now_utc,
            product: Self::PRODUCT.into(),
        }
    }

    pub(crate) fn utc_text(&self) -> String {
        format!("{}Z", compact(&local_from_ms(self.now_utc)))
    }
}

/// A new event, in canonical terms.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewEvent {
    pub uid: String,
    pub start: EventTime,
    pub end: EventTime,
    pub rrule: Option<String>,
    pub title: String,
    pub location: String,
    pub description: String,
    pub status: Status,
    pub transparency: Transparency,
    pub reminders: Vec<i64>,
}

pub(crate) fn time_line(name: &str, time: &EventTime) -> Vec<u8> {
    fold(&match time {
        EventTime::Date { date } => format!("{name};VALUE=DATE:{}", compact(&date.to_string())),
        EventTime::Floating { local } => format!("{name}:{}", compact(&local.to_string())),
        EventTime::Utc { local } => format!("{name}:{}Z", compact(&local.to_string())),
        EventTime::Zoned { local, tz } => {
            format!("{name};TZID={tz}:{}", compact(&local.to_string()))
        }
    })
}

pub(crate) fn text_line(name: &str, value: &str) -> Vec<u8> {
    fold(&format!("{name}:{}", escape_text(value)))
}

pub(crate) fn status_line(status: Status) -> Vec<u8> {
    fold(match status {
        Status::Confirmed => "STATUS:CONFIRMED",
        Status::Tentative => "STATUS:TENTATIVE",
        Status::Cancelled => "STATUS:CANCELLED",
    })
}

pub(crate) fn transparency_line(transparency: Transparency) -> Vec<u8> {
    fold(match transparency {
        Transparency::Busy => "TRANSP:OPAQUE",
        Transparency::Free => "TRANSP:TRANSPARENT",
    })
}

fn duration(minutes_before: i64) -> String {
    let minutes = -minutes_before;
    let sign = if minutes < 0 { "-" } else { "" };
    format!("{sign}PT{}M", minutes.abs())
}

/// One VALARM per reminder, a number of minutes before the start.
pub(crate) fn alarms(reminders: &[i64], title: &str) -> Vec<u8> {
    let mut out = Vec::new();
    for minutes in reminders {
        out.extend(fold("BEGIN:VALARM"));
        out.extend(fold("ACTION:DISPLAY"));
        out.extend(text_line(
            "DESCRIPTION",
            if title.is_empty() { "Reminder" } else { title },
        ));
        out.extend(fold(&format!("TRIGGER:{}", duration(*minutes))));
        out.extend(fold("END:VALARM"));
    }
    out
}

fn offset_text(seconds: i32) -> String {
    let sign = if seconds < 0 { '-' } else { '+' };
    let seconds = seconds.unsigned_abs();
    format!("{sign}{:02}{:02}", seconds / 3_600, seconds / 60 % 60)
}

/// A VTIMEZONE with one block per offset change from a year before `around`
/// to ten years after, or one STANDARD block for a zone without changes.
#[must_use]
pub fn vtimezone(tz: &str, around_utc: i64) -> Vec<u8> {
    let from = around_utc - YEAR_MS;
    let changes = transitions(tz, from, around_utc + 10 * YEAR_MS).unwrap_or_default();
    let mut out = fold("BEGIN:VTIMEZONE");
    out.extend(fold(&format!("TZID:{tz}")));
    if changes.is_empty() {
        let offset = offset_text(offset_at(tz, around_utc).unwrap_or_default());
        out.extend(fold("BEGIN:STANDARD"));
        out.extend(fold("DTSTART:19700101T000000"));
        out.extend(fold(&format!("TZOFFSETFROM:{offset}")));
        out.extend(fold(&format!("TZOFFSETTO:{offset}")));
        out.extend(fold("END:STANDARD"));
    }
    for change in changes {
        let block = if change.dst { "DAYLIGHT" } else { "STANDARD" };
        let local = local_from_ms(change.at_utc + i64::from(change.offset_before_s) * 1_000);
        out.extend(fold(&format!("BEGIN:{block}")));
        out.extend(fold(&format!("DTSTART:{}", compact(&local))));
        out.extend(fold(&format!(
            "TZOFFSETFROM:{}",
            offset_text(change.offset_before_s)
        )));
        out.extend(fold(&format!(
            "TZOFFSETTO:{}",
            offset_text(change.offset_after_s)
        )));
        if !change.abbreviation.is_empty() && !change.abbreviation.starts_with(['+', '-']) {
            out.extend(fold(&format!("TZNAME:{}", change.abbreviation)));
        }
        out.extend(fold(&format!("END:{block}")));
    }
    out.extend(fold("END:VTIMEZONE"));
    out
}

pub(crate) fn instant_of(time: &EventTime) -> i64 {
    to_utc_ms(time, "UTC").map_or_else(
        |_| match time {
            EventTime::Date { date } => key_seconds(&date.to_string()).unwrap_or_default() * 1_000,
            _ => 0,
        },
        |resolved| resolved.utc_ms(),
    )
}

/// A whole calendar resource with one event. Attendees are never written.
#[must_use]
pub fn new_event(event: &NewEvent, stamp: &Stamp) -> Vec<u8> {
    let mut out = fold("BEGIN:VCALENDAR");
    out.extend(fold("VERSION:2.0"));
    out.extend(fold(&format!("PRODID:{}", stamp.product)));
    let mut zones: Vec<&str> = [&event.start, &event.end]
        .into_iter()
        .filter_map(|time| match time {
            EventTime::Zoned { tz, .. } => Some(&**tz),
            _ => None,
        })
        .collect();
    zones.dedup();
    for zone in zones {
        out.extend(vtimezone(zone, instant_of(&event.start)));
    }
    out.extend(fold("BEGIN:VEVENT"));
    out.extend(fold(&format!("UID:{}", event.uid)));
    out.extend(fold(&format!("DTSTAMP:{}", stamp.utc_text())));
    out.extend(fold(&format!("CREATED:{}", stamp.utc_text())));
    out.extend(fold(&format!("LAST-MODIFIED:{}", stamp.utc_text())));
    out.extend(fold("SEQUENCE:0"));
    out.extend(time_line("DTSTART", &event.start));
    out.extend(time_line("DTEND", &event.end));
    if let Some(rule) = &event.rrule {
        out.extend(fold(&format!("RRULE:{rule}")));
    }
    out.extend(text_line("SUMMARY", &event.title));
    if !event.location.is_empty() {
        out.extend(text_line("LOCATION", &event.location));
    }
    if !event.description.is_empty() {
        out.extend(text_line("DESCRIPTION", &event.description));
    }
    out.extend(status_line(event.status));
    out.extend(transparency_line(event.transparency));
    out.extend(alarms(&event.reminders, &event.title));
    out.extend(fold("END:VEVENT"));
    out.extend(fold("END:VCALENDAR"));
    out
}

/// One event of an exported calendar: a master, a single event, or with
/// `recurrence_id` one date of a series under the master's UID.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportEvent {
    pub event: NewEvent,
    pub recurrence_id: Option<EventTime>,
}

/// A whole calendar as one `.ics` file, with a VTIMEZONE for every zone used.
pub fn calendar_file(name: &str, events: &[ExportEvent], stamp: &Stamp) -> Vec<u8> {
    let mut out = fold("BEGIN:VCALENDAR");
    out.extend(fold("VERSION:2.0"));
    out.extend(fold(&format!("PRODID:{}", stamp.product)));
    out.extend(text_line("X-WR-CALNAME", name));
    let mut zones: Vec<(&str, i64)> = Vec::new();
    for export in events {
        for time in [&export.event.start, &export.event.end] {
            if let EventTime::Zoned { tz, .. } = time
                && !zones.iter().any(|(known, _)| *known == &**tz)
            {
                zones.push((tz, instant_of(&export.event.start)));
            }
        }
    }
    for (zone, around) in zones {
        out.extend(vtimezone(zone, around));
    }
    for export in events {
        let event = &export.event;
        out.extend(fold("BEGIN:VEVENT"));
        out.extend(fold(&format!("UID:{}", event.uid)));
        out.extend(fold(&format!("DTSTAMP:{}", stamp.utc_text())));
        if let Some(original) = &export.recurrence_id {
            out.extend(time_line("RECURRENCE-ID", original));
        }
        out.extend(time_line("DTSTART", &event.start));
        out.extend(time_line("DTEND", &event.end));
        if let Some(rule) = &event.rrule {
            out.extend(fold(&format!("RRULE:{rule}")));
        }
        out.extend(text_line("SUMMARY", &event.title));
        if !event.location.is_empty() {
            out.extend(text_line("LOCATION", &event.location));
        }
        if !event.description.is_empty() {
            out.extend(text_line("DESCRIPTION", &event.description));
        }
        out.extend(status_line(event.status));
        out.extend(transparency_line(event.transparency));
        out.extend(alarms(&event.reminders, &event.title));
        out.extend(fold("END:VEVENT"));
    }
    out.extend(fold("END:VCALENDAR"));
    out
}
