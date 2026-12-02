use std::collections::HashMap;

use skriuw_domain::{
    CalendarEvent, CalendarEventDetails, CalendarEventLink, CalendarEventStatus, CalendarEventTime,
    EventStatus, Transparency,
};
use skriuw_ical::{
    ExportEvent, Limits, NewEvent, Stamp, Status, Transparency as IcalTransparency, calendar_file,
    parse, project,
};
use skriuw_recurrence::{EventTime, OccurrenceKey};

const MAX_REMINDER_MINUTES: i64 = 40_320;

fn status_of(status: Status) -> EventStatus {
    match status {
        Status::Confirmed => EventStatus::Confirmed,
        Status::Tentative => EventStatus::Tentative,
        Status::Cancelled => EventStatus::Cancelled,
    }
}

fn key_time(key: &str, like: &EventTime) -> Option<EventTime> {
    let value = match like {
        EventTime::Date { .. } => serde_json::json!({ "kind": "date", "date": key }),
        EventTime::Zoned { tz, .. } => {
            serde_json::json!({ "kind": "zoned", "local": key, "tz": tz.as_ref() })
        }
        EventTime::Utc { .. } => serde_json::json!({ "kind": "utc", "local": key }),
        EventTime::Floating { .. } => serde_json::json!({ "kind": "floating", "local": key }),
    };
    serde_json::from_value(value).ok()
}

/// The events of an `.ics` file as local rows of no calendar yet. Ids come
/// from `new_id`; an override takes the id of its master by UID, and an
/// override whose master is not in the file is dropped.
pub(crate) fn events_from_file(
    contents: &[u8],
    now: i64,
    mut new_id: impl FnMut() -> String,
) -> Result<Vec<CalendarEvent>, String> {
    let document = parse(contents, &Limits::default()).map_err(|error| error.to_string())?;
    let projections: Vec<_> = document
        .events()
        .filter_map(|event| project(&event, &[]))
        .collect();
    let mut masters: HashMap<String, String> = HashMap::new();
    let mut events = Vec::new();
    for projection in projections
        .iter()
        .filter(|item| item.original_start.is_none())
    {
        let id = new_id();
        masters.insert(projection.uid.clone(), id.clone());
        events.push((projection, id, None));
    }
    for projection in projections
        .iter()
        .filter(|item| item.original_start.is_some())
    {
        if let Some(master) = masters.get(&projection.uid) {
            events.push((projection, new_id(), Some(master.clone())));
        }
    }
    Ok(events
        .into_iter()
        .filter(|(projection, _, _)| {
            projection
                .original_start
                .as_deref()
                .is_none_or(|key| OccurrenceKey::parse(key).is_ok())
        })
        .map(|(projection, id, series)| CalendarEvent {
            id,
            calendar_id: String::new(),
            uid: projection.uid.clone(),
            series_id: series,
            original_start: projection.original_start.clone(),
            split_from: None,
            time: CalendarEventTime {
                start: projection.start.clone(),
                end: projection.end.clone(),
                rrule: projection
                    .original_start
                    .is_none()
                    .then(|| projection.rrule.clone())
                    .flatten(),
                rdates: if projection.original_start.is_none() {
                    projection.rdates.clone()
                } else {
                    Vec::new()
                },
                exdates: if projection.original_start.is_none() {
                    projection.exdates.clone()
                } else {
                    Vec::new()
                },
            },
            details: CalendarEventDetails {
                title: projection.title.clone(),
                location: projection.location.clone(),
                description: projection.description.clone(),
                reminders: projection
                    .reminders
                    .iter()
                    .filter(|minutes| (0..=MAX_REMINDER_MINUTES).contains(*minutes))
                    .filter_map(|minutes| i32::try_from(*minutes).ok())
                    .take(10)
                    .collect(),
                transparency: match projection.transparency {
                    IcalTransparency::Free => Transparency::Free,
                    IcalTransparency::Busy => Transparency::Busy,
                },
            },
            status: CalendarEventStatus {
                status: status_of(projection.status),
            },
            link: CalendarEventLink {
                note_id: None,
                task_id: None,
            },
            created_at: now,
            updated_at: now,
        })
        .collect())
}

/// One calendar as an `.ics` file. Overrides carry the master's UID and a
/// RECURRENCE-ID in the master's kind of time.
pub(crate) fn file_from_events(name: &str, events: &[CalendarEvent], now: i64) -> String {
    let starts: HashMap<&str, &EventTime> = events
        .iter()
        .map(|event| (event.id.as_str(), &event.time.start))
        .collect();
    let exported: Vec<ExportEvent> = events
        .iter()
        .map(|event| ExportEvent {
            event: NewEvent {
                uid: event.uid.clone(),
                start: event.time.start.clone(),
                end: event.time.end.clone(),
                rrule: event.time.rrule.clone(),
                title: event.details.title.clone(),
                location: event.details.location.clone(),
                description: event.details.description.clone(),
                status: match event.status.status {
                    EventStatus::Confirmed => Status::Confirmed,
                    EventStatus::Tentative => Status::Tentative,
                    EventStatus::Cancelled => Status::Cancelled,
                },
                transparency: match event.details.transparency {
                    Transparency::Free => IcalTransparency::Free,
                    Transparency::Busy => IcalTransparency::Busy,
                },
                reminders: event
                    .details
                    .reminders
                    .iter()
                    .map(|minutes| i64::from(*minutes))
                    .collect(),
            },
            recurrence_id: event
                .series_id
                .as_deref()
                .zip(event.original_start.as_deref())
                .and_then(|(series, key)| {
                    key_time(
                        key,
                        starts.get(series).copied().unwrap_or(&event.time.start),
                    )
                }),
        })
        .collect();
    String::from_utf8_lossy(&calendar_file(name, &exported, &Stamp::at(now))).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Test//EN\r\n\
BEGIN:VEVENT\r\nUID:standup@example.com\r\nDTSTAMP:20261201T000000Z\r\n\
DTSTART;TZID=Europe/Amsterdam:20261201T090000\r\nDTEND;TZID=Europe/Amsterdam:20261201T093000\r\n\
RRULE:FREQ=WEEKLY;COUNT=4\r\nSUMMARY:Standup\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:standup@example.com\r\nDTSTAMP:20261201T000000Z\r\n\
RECURRENCE-ID;TZID=Europe/Amsterdam:20261208T090000\r\n\
DTSTART;TZID=Europe/Amsterdam:20261208T110000\r\nDTEND;TZID=Europe/Amsterdam:20261208T113000\r\n\
SUMMARY:Standup moved\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn a_file_with_an_override_imports_and_exports_again() {
        let mut next = 0;
        let events = events_from_file(FILE.as_bytes(), 5, || {
            next += 1;
            format!("e{next}")
        })
        .expect("file must import");
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].time.rrule.as_deref(), Some("FREQ=WEEKLY;COUNT=4"));
        assert_eq!(events[1].series_id.as_deref(), Some("e1"));
        assert_eq!(
            events[1].original_start.as_deref(),
            Some("2026-12-08T09:00:00")
        );
        let written = file_from_events("Work", &events, 6);
        assert!(written.contains("RECURRENCE-ID;TZID=Europe/Amsterdam:20261208T090000"));
        assert!(written.contains("X-WR-CALNAME:Work"));
        let again = events_from_file(written.as_bytes(), 7, || "x".into()).expect("round trip");
        assert_eq!(again.len(), 2);
        assert_eq!(again[1].details.title, "Standup moved");
    }
}
