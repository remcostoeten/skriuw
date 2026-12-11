use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use skriuw_domain::{
    CalendarEvent, CalendarEventDetails, CalendarEventLink, CalendarEventStatus, CalendarEventTime,
    EventStatus, MirrorCalendar, MirrorEvent, Transparency,
};
use skriuw_recurrence::{EventTime, ZoneName, canonical_zone, to_utc_ms, wall_in_zone};

use crate::google_mapping::{Pulled, calendar_local_id, nearest_color};

pub const GRAPH_API: &str = "https://graph.microsoft.com/v1.0";
pub const OUTLOOK_PREFER: &str = "outlook.timezone=\"UTC\", outlook.body-content-type=\"text\"";
const PAST_DAYS: i64 = 60;
const FUTURE_DAYS: i64 = 400;
const DAY_MS: i64 = 86_400_000;
const REWINDOW_DAYS: i64 = 30;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlookTime {
    pub date_time: Option<String>,
    pub time_zone: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlookEvent {
    pub id: String,
    #[serde(rename = "@removed")]
    pub removed: Option<Value>,
    pub subject: Option<String>,
    pub body: Option<Value>,
    pub location: Option<Value>,
    pub start: Option<OutlookTime>,
    pub end: Option<OutlookTime>,
    pub is_all_day: Option<bool>,
    pub is_cancelled: Option<bool>,
    pub show_as: Option<String>,
    pub original_start_time_zone: Option<String>,
    pub change_key: Option<String>,
    #[serde(rename = "iCalUId")]
    pub ical_uid: Option<String>,
    #[serde(rename = "type")]
    pub kind: Option<String>,
    pub series_master_id: Option<String>,
}

impl OutlookEvent {
    /// Fills what a calendar view leaves out of a date of a series, which
    /// carries only its id, series and times, from the series master.
    pub fn with_master(mut self, master: &OutlookEvent) -> Self {
        if self.subject.is_none() {
            self.subject.clone_from(&master.subject);
            self.body.clone_from(&master.body);
            self.location.clone_from(&master.location);
            self.is_all_day = self.is_all_day.or(master.is_all_day);
            self.show_as.clone_from(&master.show_as);
            self.original_start_time_zone
                .clone_from(&master.original_start_time_zone);
            self.ical_uid.clone_from(&master.ical_uid);
        }
        self
    }
}

/// The series masters that dates in `items` need but `items` does not hold.
pub fn outlook_missing_masters(items: &[Value]) -> Vec<String> {
    let held: std::collections::HashSet<&str> = items
        .iter()
        .filter(|item| item["type"] == "seriesMaster")
        .filter_map(|item| item["id"].as_str())
        .collect();
    let mut missing: Vec<String> = items
        .iter()
        .filter(|item| item.get("subject").is_none() && item.get("@removed").is_none())
        .filter_map(|item| item["seriesMasterId"].as_str())
        .filter(|id| !held.contains(id))
        .map(str::to_owned)
        .collect();
    missing.sort();
    missing.dedup();
    missing
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OutlookCalendarEntry {
    pub id: String,
    pub name: Option<String>,
    pub hex_color: Option<String>,
    pub can_edit: Option<bool>,
    pub is_default_calendar: Option<bool>,
}

fn short_hash(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .take(10)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The local id of an Outlook event. Graph ids are long and carry `/`, so the
/// id hashes them.
pub fn outlook_event_id(calendar_id: &str, remote_id: &str) -> String {
    format!("{calendar_id}-o{}", short_hash(remote_id))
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

fn time_of(value: Value) -> Option<EventTime> {
    serde_json::from_value(value).ok()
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

fn utc_ms_of(wall: &str) -> Option<i64> {
    let wall = wall.get(..19)?;
    to_utc_ms(&time_of(json!({ "kind": "utc", "local": wall }))?, "UTC")
        .ok()
        .map(|resolved| resolved.utc_ms())
}

fn day_after(date: &str) -> Option<String> {
    let ms = utc_ms_of(&format!("{date}T00:00:00"))? + DAY_MS;
    Some(wall_in_zone(ms, "UTC").ok()?.to_string()[..10].to_owned())
}

/// An Outlook start or end, read with the UTC preference, in the local shape.
fn time_from_outlook(time: &OutlookTime, all_day: bool, zone: Option<&str>) -> Option<EventTime> {
    let text = time.date_time.as_deref()?;
    if all_day {
        return time_of(json!({ "kind": "date", "date": text.get(..10)? }));
    }
    let instant = utc_ms_of(text)?;
    match zone {
        Some(zone) if zone != "UTC" => {
            let wall = wall_in_zone(instant, zone).ok()?.to_string();
            time_of(json!({ "kind": "zoned", "local": wall, "tz": zone }))
        }
        _ => {
            let wall = wall_in_zone(instant, "UTC").ok()?.to_string();
            time_of(json!({ "kind": "utc", "local": wall }))
        }
    }
}

fn text_of(value: Option<&Value>, key: &str) -> String {
    value
        .and_then(|value| value.get(key))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
        .to_owned()
}

/// Maps one event of an Outlook calendar view. Every date of a series comes
/// as its own event, so an edit or delete touches that date only.
pub fn pulled_outlook_event(
    event: &OutlookEvent,
    calendar_id: &str,
    calendar_zone: &str,
    now: i64,
) -> Option<Pulled> {
    if event.removed.is_some() || event.is_cancelled == Some(true) {
        return Some(Pulled::Remove(event.id.clone()));
    }
    if event.kind.as_deref() == Some("seriesMaster") {
        return None;
    }
    let all_day = event.is_all_day == Some(true);
    let zone = event
        .original_start_time_zone
        .as_deref()
        .and_then(known_zone)
        .or_else(|| known_zone(calendar_zone));
    let start = time_from_outlook(event.start.as_ref()?, all_day, zone.as_deref())?;
    let end = event
        .end
        .as_ref()
        .and_then(|end| time_from_outlook(end, all_day, zone.as_deref()))
        .unwrap_or_else(|| start.clone());
    let show_as = event.show_as.as_deref();
    Some(Pulled::Upsert(Box::new(MirrorEvent {
        event: CalendarEvent {
            id: outlook_event_id(calendar_id, &event.id),
            calendar_id: calendar_id.to_owned(),
            uid: event.ical_uid.clone().unwrap_or_else(|| event.id.clone()),
            series_id: None,
            original_start: None,
            split_from: None,
            time: CalendarEventTime {
                start,
                end,
                rrule: None,
                rdates: Vec::new(),
                exdates: Vec::new(),
            },
            details: CalendarEventDetails {
                title: event.subject.clone().unwrap_or_default(),
                location: text_of(event.location.as_ref(), "displayName"),
                description: text_of(event.body.as_ref(), "content"),
                reminders: Vec::new(),
                transparency: if show_as == Some("free") {
                    Transparency::Free
                } else {
                    Transparency::Busy
                },
            },
            status: CalendarEventStatus {
                status: if show_as == Some("tentative") {
                    EventStatus::Tentative
                } else {
                    EventStatus::Confirmed
                },
            },
            link: CalendarEventLink {
                note_id: None,
                task_id: None,
            },
            created_at: now,
            updated_at: now,
        },
        remote_id: event.id.clone(),
        remote_etag: event.change_key.clone(),
    })))
}

pub fn outlook_mirror_calendar(
    connection_id: &str,
    entry: &OutlookCalendarEntry,
) -> MirrorCalendar {
    let color = entry.hex_color.as_deref().filter(|hex| hex.len() == 7);
    MirrorCalendar {
        id: calendar_local_id(connection_id, &entry.id),
        connection_id: connection_id.to_owned(),
        remote_id: entry.id.clone(),
        name: entry.name.clone().unwrap_or_else(|| "Calendar".into()),
        color: nearest_color(color).to_owned(),
        access: match (entry.can_edit, entry.is_default_calendar) {
            (_, Some(true)) => "owner",
            (Some(true), _) => "writer",
            _ => "reader",
        }
        .to_owned(),
        default_zone: "UTC".into(),
        sync_token: None,
    }
}

/// The window a calendar view pull covers, from 60 days back to 400 ahead.
fn window(now: i64) -> (i64, String, String) {
    let day = now - now.rem_euclid(DAY_MS);
    let start = day - PAST_DAYS * DAY_MS;
    let stamp = |ms: i64| {
        wall_in_zone(ms, "UTC")
            .map(|wall| format!("{wall}Z"))
            .unwrap_or_default()
    };
    (start, stamp(start), stamp(day + FUTURE_DAYS * DAY_MS))
}

/// The calendar view request of a pull: the stored delta link while its
/// window is recent, else a new full window. The sync token holds the start
/// of the window and the delta link.
pub fn outlook_events_url(calendar: &MirrorCalendar, now: i64) -> (String, bool) {
    if let Some((start, link)) = calendar
        .sync_token
        .as_deref()
        .and_then(|token| token.split_once('|'))
        && let Ok(start) = start.parse::<i64>()
        && now - start < (PAST_DAYS + REWINDOW_DAYS) * DAY_MS
        && link.starts_with(GRAPH_API)
    {
        return (link.to_owned(), true);
    }
    let (_, from, to) = window(now);
    (
        format!(
            "{GRAPH_API}/me/calendars/{}/calendarView/delta?startDateTime={from}&endDateTime={to}",
            crate::encode(&calendar.remote_id)
        ),
        false,
    )
}

/// The sync token to keep after a pull that ended at `delta_link`.
pub fn outlook_sync_token(
    calendar: &MirrorCalendar,
    full: bool,
    delta_link: &str,
    now: i64,
) -> String {
    let start = if full {
        window(now).0
    } else {
        calendar
            .sync_token
            .as_deref()
            .and_then(|token| token.split_once('|'))
            .and_then(|(start, _)| start.parse().ok())
            .unwrap_or_else(|| window(now).0)
    };
    format!("{start}|{delta_link}")
}

fn outlook_time(time: &EventTime, calendar_zone: &str) -> Value {
    let wall = wall_text(time);
    match time {
        EventTime::Date { .. } => {
            json!({ "dateTime": format!("{wall}T00:00:00"), "timeZone": "UTC" })
        }
        EventTime::Zoned { tz, .. } => json!({ "dateTime": wall, "timeZone": tz.as_ref() }),
        EventTime::Utc { .. } => json!({ "dateTime": wall, "timeZone": "UTC" }),
        EventTime::Floating { .. } => json!({ "dateTime": wall, "timeZone": calendar_zone }),
    }
}

const WEEKDAYS: [(&str, &str); 7] = [
    ("MO", "monday"),
    ("TU", "tuesday"),
    ("WE", "wednesday"),
    ("TH", "thursday"),
    ("FR", "friday"),
    ("SA", "saturday"),
    ("SU", "sunday"),
];

const POSITIONS: [(&str, &str); 5] = [
    ("1", "first"),
    ("2", "second"),
    ("3", "third"),
    ("4", "fourth"),
    ("-1", "last"),
];

fn weekday_name(code: &str) -> Option<&'static str> {
    WEEKDAYS
        .iter()
        .find(|(short, _)| *short == code)
        .map(|(_, name)| *name)
}

fn start_date(time: &EventTime) -> String {
    wall_text(time).get(..10).unwrap_or_default().to_owned()
}

fn until_date(text: &str) -> Option<String> {
    let digits = text.get(..8)?;
    digits
        .bytes()
        .all(|byte| byte.is_ascii_digit())
        .then(|| format!("{}-{}-{}", &digits[..4], &digits[4..6], &digits[6..8]))
}

/// A repeat rule as Outlook's pattern, for the rules Outlook can hold:
/// daily, weekly on some days, monthly or yearly on a day or a numbered
/// weekday, ending never, after a count or on a date.
pub fn outlook_recurrence(rule: &str, start: &EventTime) -> Result<Value, String> {
    let refuse = || "Outlook cannot repeat an event this way. Pick a simpler repeat.".to_owned();
    let mut parts = std::collections::HashMap::new();
    for part in rule.split(';').filter(|part| !part.is_empty()) {
        let (name, value) = part.split_once('=').ok_or_else(refuse)?;
        parts.insert(name, value);
    }
    let interval: u32 = parts
        .get("INTERVAL")
        .map_or(Ok(1), |value| value.parse())
        .map_err(|_| refuse())?;
    let date = start_date(start);
    let month: u32 = date
        .get(5..7)
        .and_then(|text| text.parse().ok())
        .unwrap_or(1);
    let day: u32 = date
        .get(8..10)
        .and_then(|text| text.parse().ok())
        .unwrap_or(1);
    let by_day: Vec<&str> = parts
        .get("BYDAY")
        .map(|value| value.split(',').collect())
        .unwrap_or_default();
    let allowed = [
        "FREQ",
        "INTERVAL",
        "COUNT",
        "UNTIL",
        "BYDAY",
        "BYMONTHDAY",
        "BYMONTH",
        "WKST",
    ];
    if parts.keys().any(|name| !allowed.contains(name)) {
        return Err(refuse());
    }
    let numbered = |value: &str| -> Option<(&'static str, &'static str)> {
        let split = value.len().checked_sub(2)?;
        let (position, code) = value.split_at(split);
        let index = POSITIONS
            .iter()
            .find(|(number, _)| *number == position.trim_start_matches('+'))?
            .1;
        Some((index, weekday_name(code)?))
    };
    let pattern = match *parts.get("FREQ").ok_or_else(refuse)? {
        "DAILY" if by_day.is_empty() => json!({ "type": "daily", "interval": interval }),
        "WEEKLY" => {
            let days: Option<Vec<&str>> = if by_day.is_empty() {
                weekday_of_date(&date).map(|name| vec![name])
            } else {
                by_day.iter().map(|code| weekday_name(code)).collect()
            };
            json!({ "type": "weekly", "interval": interval, "daysOfWeek": days.ok_or_else(refuse)?, "firstDayOfWeek": "monday" })
        }
        "MONTHLY" if by_day.is_empty() => {
            let day_of_month: u32 = parts
                .get("BYMONTHDAY")
                .map_or(Ok(day), |value| value.parse())
                .map_err(|_| refuse())?;
            json!({ "type": "absoluteMonthly", "interval": interval, "dayOfMonth": day_of_month })
        }
        "MONTHLY" if by_day.len() == 1 => {
            let (index, weekday) = numbered(by_day[0]).ok_or_else(refuse)?;
            json!({ "type": "relativeMonthly", "interval": interval, "daysOfWeek": [weekday], "index": index })
        }
        "YEARLY" if by_day.is_empty() => {
            let month: u32 = parts
                .get("BYMONTH")
                .map_or(Ok(month), |value| value.parse())
                .map_err(|_| refuse())?;
            let day_of_month: u32 = parts
                .get("BYMONTHDAY")
                .map_or(Ok(day), |value| value.parse())
                .map_err(|_| refuse())?;
            json!({ "type": "absoluteYearly", "interval": interval, "month": month, "dayOfMonth": day_of_month })
        }
        "YEARLY" if by_day.len() == 1 => {
            let (index, weekday) = numbered(by_day[0]).ok_or_else(refuse)?;
            let month: u32 = parts
                .get("BYMONTH")
                .map_or(Ok(month), |value| value.parse())
                .map_err(|_| refuse())?;
            json!({ "type": "relativeYearly", "interval": interval, "month": month, "daysOfWeek": [weekday], "index": index })
        }
        _ => return Err(refuse()),
    };
    let range = match (parts.get("COUNT"), parts.get("UNTIL")) {
        (Some(count), None) => {
            let count: u32 = count.parse().map_err(|_| refuse())?;
            json!({ "type": "numbered", "startDate": date, "numberOfOccurrences": count })
        }
        (None, Some(until)) => {
            json!({ "type": "endDate", "startDate": date, "endDate": until_date(until).ok_or_else(refuse)? })
        }
        (None, None) => json!({ "type": "noEnd", "startDate": date }),
        _ => return Err(refuse()),
    };
    Ok(json!({ "pattern": pattern, "range": range }))
}

fn weekday_of_date(date: &str) -> Option<&'static str> {
    let ms = utc_ms_of(&format!("{}T00:00:00", date.get(..10)?))?;
    let days = ms.div_euclid(DAY_MS);
    let names = [
        "thursday",
        "friday",
        "saturday",
        "sunday",
        "monday",
        "tuesday",
        "wednesday",
    ];
    names
        .get(usize::try_from(days.rem_euclid(7)).ok()?)
        .copied()
}

/// The body of an Outlook insert or patch. One date of a series never takes
/// a repeat rule.
pub fn outlook_body(
    time: &CalendarEventTime,
    details: &CalendarEventDetails,
    status: EventStatus,
    calendar_zone: &str,
    with_recurrence: bool,
) -> Result<Value, String> {
    let all_day = matches!(time.start, EventTime::Date { .. });
    let end = match (&time.end, all_day) {
        (EventTime::Date { .. }, true) if wall_text(&time.end) == wall_text(&time.start) => {
            time_of(json!({ "kind": "date", "date": day_after(&wall_text(&time.start)).unwrap_or_default() }))
                .unwrap_or_else(|| time.end.clone())
        }
        _ => time.end.clone(),
    };
    let mut body = json!({
        "subject": details.title,
        "body": { "contentType": "text", "content": details.description },
        "location": { "displayName": details.location },
        "start": outlook_time(&time.start, calendar_zone),
        "end": outlook_time(&end, calendar_zone),
        "isAllDay": all_day,
        "showAs": match (status, details.transparency) {
            (EventStatus::Tentative, _) => "tentative",
            (_, Transparency::Free) => "free",
            _ => "busy",
        },
    });
    if with_recurrence && let Some(rule) = &time.rrule {
        body["recurrence"] = outlook_recurrence(rule, &time.start)?;
    }
    Ok(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(value: Value) -> OutlookEvent {
        serde_json::from_value(value).expect("event")
    }

    #[test]
    fn a_timed_event_keeps_its_wall_time_in_its_zone() {
        let Some(Pulled::Upsert(mirror)) = pulled_outlook_event(
            &event(json!({
                "id": "AAMk/abc=", "subject": "Standup", "changeKey": "ck1",
                "start": { "dateTime": "2026-12-01T08:00:00.0000000", "timeZone": "UTC" },
                "end": { "dateTime": "2026-12-01T08:30:00.0000000", "timeZone": "UTC" },
                "originalStartTimeZone": "W. Europe Standard Time",
                "body": { "contentType": "text", "content": "Agenda\r\n" },
                "location": { "displayName": "Room 4" },
                "showAs": "busy", "type": "occurrence", "seriesMasterId": "AAMk/master="
            })),
            "gc1",
            "UTC",
            5,
        ) else {
            panic!("upsert expected");
        };
        assert!(mirror.event.id.starts_with("gc1-o"));
        assert!(!mirror.event.id.contains('/'));
        assert_eq!(
            serde_json::to_value(&mirror.event.time.start).expect("json"),
            json!({ "kind": "zoned", "local": "2026-12-01T09:00:00", "tz": "Europe/Berlin" })
        );
        assert_eq!(mirror.event.details.description, "Agenda");
        assert_eq!(mirror.event.details.location, "Room 4");
        assert_eq!(mirror.remote_id, "AAMk/abc=");
        assert!(mirror.event.series_id.is_none());
    }

    #[test]
    fn all_day_events_and_removals() {
        let Some(Pulled::Upsert(party)) = pulled_outlook_event(
            &event(json!({
                "id": "p", "isAllDay": true,
                "start": { "dateTime": "2026-12-24T00:00:00.0000000", "timeZone": "UTC" },
                "end": { "dateTime": "2026-12-26T00:00:00.0000000", "timeZone": "UTC" },
                "showAs": "free"
            })),
            "gc1",
            "UTC",
            5,
        ) else {
            panic!("upsert expected");
        };
        assert_eq!(
            serde_json::to_value(&party.event.time.end).expect("json"),
            json!({ "kind": "date", "date": "2026-12-26" })
        );
        assert_eq!(party.event.details.transparency, Transparency::Free);
        assert_eq!(
            pulled_outlook_event(
                &event(json!({ "id": "gone", "@removed": { "reason": "deleted" } })),
                "gc1",
                "UTC",
                5
            ),
            Some(Pulled::Remove("gone".into()))
        );
        assert_eq!(
            pulled_outlook_event(
                &event(json!({ "id": "m", "type": "seriesMaster" })),
                "gc1",
                "UTC",
                5
            ),
            None
        );
    }

    #[test]
    fn dates_of_a_series_take_the_master_details() {
        let items = vec![
            json!({ "id": "d1", "type": "occurrence", "seriesMasterId": "m1",
                "start": { "dateTime": "2026-12-25T00:00:00.0000000", "timeZone": "UTC" },
                "end": { "dateTime": "2026-12-26T00:00:00.0000000", "timeZone": "UTC" } }),
            json!({ "id": "d2", "type": "occurrence", "seriesMasterId": "m2" }),
            json!({ "id": "m1", "type": "seriesMaster", "subject": "Eerste Kerstdag", "isAllDay": true }),
        ];
        assert_eq!(outlook_missing_masters(&items), vec!["m2".to_owned()]);
        let master = event(items[2].clone());
        let Some(Pulled::Upsert(day)) = pulled_outlook_event(
            &event(items[0].clone()).with_master(&master),
            "gc1",
            "UTC",
            5,
        ) else {
            panic!("upsert expected");
        };
        assert_eq!(day.event.details.title, "Eerste Kerstdag");
        assert_eq!(
            serde_json::to_value(&day.event.time.start).expect("json"),
            json!({ "kind": "date", "date": "2026-12-25" })
        );
    }

    #[test]
    fn repeat_rules_become_outlook_patterns() {
        let start = time_of(
            json!({ "kind": "zoned", "local": "2026-12-01T09:00:00", "tz": "Europe/Amsterdam" }),
        )
        .expect("time");
        assert_eq!(
            outlook_recurrence("FREQ=WEEKLY;BYDAY=TU,TH;COUNT=6", &start).expect("pattern"),
            json!({
                "pattern": { "type": "weekly", "interval": 1, "daysOfWeek": ["tuesday", "thursday"], "firstDayOfWeek": "monday" },
                "range": { "type": "numbered", "startDate": "2026-12-01", "numberOfOccurrences": 6 }
            })
        );
        assert_eq!(
            outlook_recurrence("FREQ=WEEKLY", &start).expect("pattern")["pattern"]["daysOfWeek"],
            json!(["tuesday"])
        );
        assert_eq!(
            outlook_recurrence("FREQ=MONTHLY;BYDAY=-1FR;UNTIL=20270601T000000Z", &start)
                .expect("pattern"),
            json!({
                "pattern": { "type": "relativeMonthly", "interval": 1, "daysOfWeek": ["friday"], "index": "last" },
                "range": { "type": "endDate", "startDate": "2026-12-01", "endDate": "2027-06-01" }
            })
        );
        assert!(outlook_recurrence("FREQ=DAILY;BYHOUR=9", &start).is_err());
    }

    #[test]
    fn pulls_keep_their_window_until_it_ages() {
        let mut calendar = outlook_mirror_calendar(
            "c1",
            &OutlookCalendarEntry {
                id: "cal/1".into(),
                name: Some("Work".into()),
                hex_color: Some("#16a765".into()),
                can_edit: Some(true),
                is_default_calendar: None,
            },
        );
        assert_eq!(calendar.color, "green");
        assert_eq!(calendar.access, "writer");
        let now = 1_796_000_000_000;
        let (url, incremental) = outlook_events_url(&calendar, now);
        assert!(!incremental);
        assert!(url.contains("/calendars/cal%2F1/calendarView/delta?startDateTime="));
        calendar.sync_token = Some(outlook_sync_token(
            &calendar,
            true,
            &format!("{GRAPH_API}/delta?t=1"),
            now,
        ));
        assert!(outlook_events_url(&calendar, now + DAY_MS).1);
        assert!(!outlook_events_url(&calendar, now + 40 * DAY_MS).1);
    }
}
