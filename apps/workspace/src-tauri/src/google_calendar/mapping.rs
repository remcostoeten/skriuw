use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use skriuw_domain::{
    CalendarEvent, CalendarEventDetails, CalendarEventLink, CalendarEventStatus, CalendarEventTime,
    EventStatus, MirrorCalendar, MirrorEvent, Transparency,
};
use skriuw_recurrence::{
    EventTime, RuleText, ZoneName, canonical_zone, parse_rule, print_rule, to_utc_ms,
    until_for_provider, until_from_provider, wall_in_zone,
};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoogleTime {
    pub date: Option<String>,
    pub date_time: Option<String>,
    pub time_zone: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoogleEvent {
    pub id: String,
    pub status: Option<String>,
    pub summary: Option<String>,
    pub description: Option<String>,
    pub location: Option<String>,
    pub start: Option<GoogleTime>,
    pub end: Option<GoogleTime>,
    pub recurrence: Option<Vec<String>>,
    pub recurring_event_id: Option<String>,
    pub original_start_time: Option<GoogleTime>,
    pub etag: Option<String>,
    pub transparency: Option<String>,
    #[serde(rename = "iCalUID")]
    pub ical_uid: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoogleCalendarEntry {
    pub id: String,
    pub summary: Option<String>,
    pub summary_override: Option<String>,
    pub background_color: Option<String>,
    pub access_role: Option<String>,
    pub time_zone: Option<String>,
    pub deleted: Option<bool>,
}

/// What one pulled Google event does to the mirror.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Pulled {
    Upsert(Box<MirrorEvent>),
    Remove(String),
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub(crate) fn calendar_local_id(connection_id: &str, remote_id: &str) -> String {
    let digest = Sha256::digest(format!("{connection_id}\n{remote_id}").as_bytes());
    format!("gc{}", &hex(&digest)[..20])
}

pub(crate) fn event_local_id(calendar_id: &str, remote_id: &str) -> String {
    format!("{calendar_id}-{remote_id}")
}

fn known_zone(name: &str) -> Option<String> {
    if name == "UTC" {
        return Some(name.into());
    }
    match canonical_zone(name) {
        ZoneName::Iana(zone) | ZoneName::WindowsMapped(zone) => Some(zone),
        ZoneName::Unknown => None,
    }
}

fn utc_time(local: &str) -> Option<EventTime> {
    serde_json::from_value(json!({ "kind": "utc", "local": local })).ok()
}

fn date_time(date: &str) -> Option<EventTime> {
    serde_json::from_value(json!({ "kind": "date", "date": date })).ok()
}

fn zoned_time(local: &str, zone: &str) -> Option<EventTime> {
    serde_json::from_value(json!({ "kind": "zoned", "local": local, "tz": zone })).ok()
}

fn wall_text(time: &EventTime) -> String {
    match serde_json::to_value(time).unwrap_or_default() {
        Value::Object(map) => map
            .get("local")
            .or_else(|| map.get("date"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned(),
        _ => String::new(),
    }
}

/// Milliseconds of an RFC 3339 instant such as `2026-12-01T09:00:00+01:00`.
pub(crate) fn parse_instant(text: &str) -> Option<i64> {
    if text.len() < 20 {
        return None;
    }
    let wall = &text[..19];
    let mut rest = &text[19..];
    if let Some(stripped) = rest.strip_prefix('.') {
        let digits = stripped.bytes().take_while(u8::is_ascii_digit).count();
        rest = &stripped[digits..];
    }
    let offset_minutes = if rest == "Z" {
        0
    } else {
        let sign = match rest.as_bytes().first()? {
            b'+' => 1,
            b'-' => -1,
            _ => return None,
        };
        let hours: i64 = rest.get(1..3)?.parse().ok()?;
        let minutes: i64 = rest.get(4..6)?.parse().ok()?;
        sign * (hours * 60 + minutes)
    };
    let as_utc = to_utc_ms(&utc_time(wall)?, "UTC").ok()?.utc_ms();
    Some(as_utc - offset_minutes * 60_000)
}

fn wall_of(utc_ms: i64, zone: &str) -> Option<String> {
    wall_in_zone(utc_ms, zone).ok().map(|wall| wall.to_string())
}

/// A Google start or end in the local shape: a date, or the wall time in the
/// event's zone, else the calendar's.
pub(crate) fn time_from_google(time: &GoogleTime, calendar_zone: &str) -> Option<EventTime> {
    if let Some(date) = &time.date {
        return date_time(date);
    }
    let instant = parse_instant(time.date_time.as_deref()?)?;
    let zone = time
        .time_zone
        .as_deref()
        .and_then(known_zone)
        .or_else(|| known_zone(calendar_zone));
    match zone {
        Some(zone) if zone != "UTC" => zoned_time(&wall_of(instant, &zone)?, &zone),
        _ => utc_time(&wall_of(instant, "UTC")?),
    }
}

fn basic_to_key(value: &str, zone: Option<&str>, master: &EventTime) -> Option<String> {
    let digits: String = value.chars().filter(char::is_ascii_alphanumeric).collect();
    if digits.len() == 8 {
        return Some(format!(
            "{}-{}-{}",
            &digits[..4],
            &digits[4..6],
            &digits[6..8]
        ));
    }
    if digits.len() < 15 {
        return None;
    }
    let wall = format!(
        "{}-{}-{}T{}:{}:{}",
        &digits[..4],
        &digits[4..6],
        &digits[6..8],
        &digits[9..11],
        &digits[11..13],
        &digits[13..15]
    );
    let instant = if digits.ends_with('Z') {
        to_utc_ms(&utc_time(&wall)?, "UTC").ok()?.utc_ms()
    } else if let Some(zone) = zone.and_then(known_zone) {
        to_utc_ms(&zoned_time(&wall, &zone)?, "UTC").ok()?.utc_ms()
    } else {
        return Some(wall);
    };
    match master {
        EventTime::Zoned { tz, .. } => wall_of(instant, tz),
        EventTime::Date { .. } => wall_of(instant, "UTC").map(|wall| wall[..10].to_owned()),
        _ => wall_of(instant, "UTC"),
    }
}

fn dates_of(line: &str, master: &EventTime) -> Vec<String> {
    let Some((head, values)) = line.split_once(':') else {
        return Vec::new();
    };
    let zone = head.split(';').find_map(|part| part.strip_prefix("TZID="));
    values
        .split(',')
        .filter_map(|value| basic_to_key(value, zone, master))
        .collect()
}

fn local_rule(text: &str, start: &EventTime) -> String {
    match parse_rule(text) {
        Ok(RuleText::Computable(rule)) => until_from_provider(&rule, start)
            .map(|rule| print_rule(&rule))
            .unwrap_or_else(|_| text.to_owned()),
        _ => text.to_owned(),
    }
}

fn recurrence_of(
    lines: &[String],
    start: &EventTime,
) -> (Option<String>, Vec<String>, Vec<String>) {
    let mut rule = None;
    let mut rdates = Vec::new();
    let mut exdates = Vec::new();
    for line in lines {
        if let Some(text) = line.strip_prefix("RRULE:") {
            rule = Some(local_rule(text, start));
        } else if line.starts_with("EXDATE") {
            exdates.extend(dates_of(line, start));
        } else if line.starts_with("RDATE") {
            rdates.extend(dates_of(line, start));
        }
    }
    rdates.sort();
    rdates.dedup();
    exdates.sort();
    exdates.dedup();
    (rule, rdates, exdates)
}

fn status_of(status: Option<&str>) -> EventStatus {
    match status {
        Some("tentative") => EventStatus::Tentative,
        Some("cancelled") => EventStatus::Cancelled,
        _ => EventStatus::Confirmed,
    }
}

fn key_of(original: &GoogleTime, calendar_zone: &str) -> Option<(String, EventTime)> {
    let time = time_from_google(original, calendar_zone)?;
    Some((wall_text(&time), time))
}

/// Maps one event of a pull. A cancelled single event or master is a
/// removal; a cancelled instance is a cancelled override, so the date stays
/// hidden.
pub(crate) fn pulled_event(
    event: &GoogleEvent,
    calendar_id: &str,
    calendar_zone: &str,
    now: i64,
) -> Option<Pulled> {
    let cancelled = event.status.as_deref() == Some("cancelled");
    if cancelled && event.recurring_event_id.is_none() {
        return Some(Pulled::Remove(event.id.clone()));
    }
    let (series_id, original_start, fallback) =
        match (&event.recurring_event_id, &event.original_start_time) {
            (Some(master), Some(original)) => {
                let (key, time) = key_of(original, calendar_zone)?;
                (
                    Some(event_local_id(calendar_id, master)),
                    Some(key),
                    Some(time),
                )
            }
            _ => (None, None, None),
        };
    let start = match (&event.start, &fallback) {
        (Some(start), _) => time_from_google(start, calendar_zone)?,
        (None, Some(time)) => time.clone(),
        (None, None) => return None,
    };
    let end = event
        .end
        .as_ref()
        .and_then(|end| time_from_google(end, calendar_zone))
        .unwrap_or_else(|| start.clone());
    let (rrule, rdates, exdates) = match (&event.recurrence, &series_id) {
        (Some(lines), None) => recurrence_of(lines, &start),
        _ => (None, Vec::new(), Vec::new()),
    };
    let id = event_local_id(calendar_id, &event.id);
    Some(Pulled::Upsert(Box::new(MirrorEvent {
        event: CalendarEvent {
            id,
            calendar_id: calendar_id.to_owned(),
            uid: event.ical_uid.clone().unwrap_or_else(|| event.id.clone()),
            series_id,
            original_start,
            split_from: None,
            time: CalendarEventTime {
                start,
                end,
                rrule,
                rdates,
                exdates,
            },
            details: CalendarEventDetails {
                title: event.summary.clone().unwrap_or_default(),
                location: event.location.clone().unwrap_or_default(),
                description: event.description.clone().unwrap_or_default(),
                reminders: Vec::new(),
                transparency: if event.transparency.as_deref() == Some("transparent") {
                    Transparency::Free
                } else {
                    Transparency::Busy
                },
            },
            status: CalendarEventStatus {
                status: status_of(event.status.as_deref()),
            },
            link: CalendarEventLink {
                note_id: None,
                task_id: None,
            },
            created_at: now,
            updated_at: now,
        },
        remote_id: event.id.clone(),
        remote_etag: event.etag.clone(),
    })))
}

fn hue_of(color: &str) -> Option<(f64, f64)> {
    let hex = color.strip_prefix('#')?;
    if hex.len() != 6 {
        return None;
    }
    let channel = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16).ok().map(f64::from);
    let (red, green, blue) = (
        channel(0)? / 255.0,
        channel(2)? / 255.0,
        channel(4)? / 255.0,
    );
    let max = red.max(green).max(blue);
    let min = red.min(green).min(blue);
    let delta = max - min;
    let saturation = if max == 0.0 { 0.0 } else { delta / max };
    if delta == 0.0 {
        return Some((0.0, saturation));
    }
    let hue = if (max - red).abs() < f64::EPSILON {
        60.0 * ((green - blue) / delta).rem_euclid(6.0)
    } else if (max - green).abs() < f64::EPSILON {
        60.0 * ((blue - red) / delta + 2.0)
    } else {
        60.0 * ((red - green) / delta + 4.0)
    };
    Some((hue, saturation))
}

/// The nearest of the nine calendar colours to a Google colour.
pub(crate) fn nearest_color(color: Option<&str>) -> &'static str {
    let Some((hue, saturation)) = color.and_then(hue_of) else {
        return "blue";
    };
    if saturation < 0.15 {
        return "gray";
    }
    const HUES: [(f64, &str); 8] = [
        (0.0, "red"),
        (25.0, "orange"),
        (45.0, "amber"),
        (140.0, "green"),
        (175.0, "teal"),
        (215.0, "blue"),
        (270.0, "purple"),
        (330.0, "pink"),
    ];
    HUES.iter()
        .min_by(|left, right| {
            let distance = |target: f64| {
                let gap = (hue - target).abs();
                gap.min(360.0 - gap)
            };
            distance(left.0).total_cmp(&distance(right.0))
        })
        .map_or("blue", |(_, name)| name)
}

pub(crate) fn mirror_calendar(
    connection_id: &str,
    entry: &GoogleCalendarEntry,
) -> Option<MirrorCalendar> {
    if entry.deleted == Some(true) {
        return None;
    }
    let access = match entry.access_role.as_deref() {
        Some("owner") => "owner",
        Some("writer") => "writer",
        _ => "reader",
    };
    Some(MirrorCalendar {
        id: calendar_local_id(connection_id, &entry.id),
        connection_id: connection_id.to_owned(),
        remote_id: entry.id.clone(),
        name: entry
            .summary_override
            .clone()
            .or_else(|| entry.summary.clone())
            .unwrap_or_else(|| entry.id.clone()),
        color: nearest_color(entry.background_color.as_deref()).to_owned(),
        access: access.to_owned(),
        default_zone: entry
            .time_zone
            .as_deref()
            .and_then(known_zone)
            .unwrap_or_else(|| "UTC".into()),
        sync_token: None,
    })
}

/// A local start or end as Google writes it.
pub(crate) fn google_time(time: &EventTime, calendar_zone: &str) -> Value {
    match time {
        EventTime::Date { .. } => json!({ "date": wall_text(time) }),
        EventTime::Zoned { tz, .. } => {
            json!({ "dateTime": wall_text(time), "timeZone": tz.as_ref() })
        }
        EventTime::Utc { .. } => json!({ "dateTime": format!("{}Z", wall_text(time)) }),
        EventTime::Floating { .. } => {
            json!({ "dateTime": wall_text(time), "timeZone": calendar_zone })
        }
    }
}

fn provider_rule(text: &str, start: &EventTime) -> String {
    match parse_rule(text) {
        Ok(RuleText::Computable(rule)) => until_for_provider(&rule, start)
            .map(|rule| print_rule(&rule))
            .unwrap_or_else(|_| text.to_owned()),
        _ => text.to_owned(),
    }
}

/// The body of an insert or a patch. `with_recurrence` is false for one
/// date of a series, which Google refuses to give a rule.
pub(crate) fn google_body(
    time: &CalendarEventTime,
    details: &CalendarEventDetails,
    status: EventStatus,
    calendar_zone: &str,
    with_recurrence: bool,
) -> Value {
    let mut body = json!({
        "summary": details.title,
        "location": details.location,
        "description": details.description,
        "start": google_time(&time.start, calendar_zone),
        "end": google_time(&time.end, calendar_zone),
        "status": status.as_str(),
        "transparency": if details.transparency == Transparency::Free { "transparent" } else { "opaque" },
    });
    if with_recurrence {
        let lines: Vec<String> = time
            .rrule
            .iter()
            .map(|rule| format!("RRULE:{}", provider_rule(rule, &time.start)))
            .collect();
        body["recurrence"] = json!(lines);
    }
    body
}

/// The id Google gives the date `key` of a series.
pub(crate) fn instance_id(
    master_remote_id: &str,
    key: &str,
    master_start: &EventTime,
) -> Option<String> {
    if let EventTime::Date { .. } = master_start {
        return Some(format!("{master_remote_id}_{}", key.replace('-', "")));
    }
    let time = match master_start {
        EventTime::Zoned { tz, .. } => zoned_time(key, tz)?,
        _ => utc_time(key)?,
    };
    let utc = to_utc_ms(&time, "UTC").ok()?.utc_ms();
    let wall = wall_of(utc, "UTC")?;
    Some(format!(
        "{master_remote_id}_{}Z",
        wall.replace(['-', ':'], "")
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(value: Value) -> GoogleEvent {
        serde_json::from_value(value).expect("event")
    }

    #[test]
    fn a_timed_event_keeps_its_wall_time_in_its_zone() {
        let pulled = pulled_event(
            &event(json!({
                "id": "abc", "status": "confirmed", "summary": "Standup", "etag": "\"1\"",
                "start": { "dateTime": "2026-12-01T08:00:00Z", "timeZone": "Europe/Amsterdam" },
                "end": { "dateTime": "2026-12-01T10:00:00+01:00", "timeZone": "Europe/Amsterdam" },
                "recurrence": ["RRULE:FREQ=WEEKLY;UNTIL=20261222T075959Z", "EXDATE;TZID=Europe/Amsterdam:20261208T090000"]
            })),
            "gc1",
            "UTC",
            5,
        );
        let Some(Pulled::Upsert(mirror)) = pulled else {
            panic!("upsert expected");
        };
        assert_eq!(mirror.event.id, "gc1-abc");
        assert_eq!(
            serde_json::to_value(&mirror.event.time.start).expect("json"),
            json!({ "kind": "zoned", "local": "2026-12-01T09:00:00", "tz": "Europe/Amsterdam" })
        );
        assert_eq!(
            mirror.event.time.rrule.as_deref(),
            Some("FREQ=WEEKLY;UNTIL=20261222T085959")
        );
        assert_eq!(mirror.event.time.exdates, vec!["2026-12-08T09:00:00"]);
        assert_eq!(mirror.remote_etag.as_deref(), Some("\"1\""));
    }

    #[test]
    fn instances_become_overrides_and_cancelled_singles_removals() {
        let moved = pulled_event(
            &event(json!({
                "id": "abc_20261215T080000Z", "recurringEventId": "abc", "status": "confirmed",
                "originalStartTime": { "dateTime": "2026-12-15T09:00:00+01:00", "timeZone": "Europe/Amsterdam" },
                "start": { "dateTime": "2026-12-15T11:00:00+01:00", "timeZone": "Europe/Amsterdam" },
                "end": { "dateTime": "2026-12-15T12:00:00+01:00", "timeZone": "Europe/Amsterdam" }
            })),
            "gc1",
            "Europe/Amsterdam",
            5,
        );
        let Some(Pulled::Upsert(moved)) = moved else {
            panic!("upsert expected");
        };
        assert_eq!(moved.event.series_id.as_deref(), Some("gc1-abc"));
        assert_eq!(
            moved.event.original_start.as_deref(),
            Some("2026-12-15T09:00:00")
        );
        let hidden = pulled_event(
            &event(json!({
                "id": "abc_20261222T080000Z", "recurringEventId": "abc", "status": "cancelled",
                "originalStartTime": { "dateTime": "2026-12-22T08:00:00Z", "timeZone": "Europe/Amsterdam" }
            })),
            "gc1",
            "Europe/Amsterdam",
            5,
        );
        let Some(Pulled::Upsert(hidden)) = hidden else {
            panic!("upsert expected");
        };
        assert_eq!(hidden.event.status.status, EventStatus::Cancelled);
        assert_eq!(
            pulled_event(
                &event(json!({ "id": "gone", "status": "cancelled" })),
                "gc1",
                "UTC",
                5
            ),
            Some(Pulled::Remove("gone".into()))
        );
    }

    #[test]
    fn all_day_events_and_instance_ids() {
        let Some(Pulled::Upsert(party)) = pulled_event(
            &event(json!({
                "id": "p", "start": { "date": "2026-12-24" }, "end": { "date": "2026-12-26" }
            })),
            "gc1",
            "UTC",
            5,
        ) else {
            panic!("upsert expected");
        };
        assert_eq!(
            google_time(&party.event.time.start, "UTC"),
            json!({ "date": "2026-12-24" })
        );
        let zoned = zoned_time("2026-12-15T09:00:00", "Europe/Amsterdam").expect("time");
        assert_eq!(
            instance_id("abc", "2026-12-15T09:00:00", &zoned).as_deref(),
            Some("abc_20261215T080000Z")
        );
        assert_eq!(
            instance_id("p", "2026-12-24", &party.event.time.start).as_deref(),
            Some("p_20261224")
        );
        assert_eq!(nearest_color(Some("#16a765")), "green");
        assert_eq!(nearest_color(Some("#a4bdfc")), "blue");
    }
}
