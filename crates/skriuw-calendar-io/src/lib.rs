#![forbid(unsafe_code)]

mod files;
mod google_mapping;
mod split;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use skriuw_domain::{
    CalendarEvent, CalendarEventDetails, CalendarEventTime, EventStatus, MirrorCalendar,
    MirrorPage, SplitCalendarSeries,
};
use skriuw_storage::WorkspaceStorage;

pub use files::{events_from_file, file_from_events};
pub use google_mapping::{
    GoogleCalendarEntry, GoogleEvent, GoogleTime, Pulled, calendar_local_id, event_local_id,
    google_body, google_time, instance_id, mirror_calendar, nearest_color, parse_instant,
    pulled_event, time_from_google,
};
pub use split::split_series;

pub const GOOGLE_API: &str = "https://www.googleapis.com/calendar/v3";

/// Percent-encodes a URL component.
pub fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// A change asked for on a calendar of a connected account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum GoogleCalendarWrite {
    Create {
        calendar_id: String,
        time: CalendarEventTime,
        details: CalendarEventDetails,
        #[serde(default)]
        status: Option<EventStatus>,
        #[serde(default)]
        sharing: Option<GoogleSharing>,
    },
    Update {
        event_id: String,
        time: Option<CalendarEventTime>,
        details: CalendarEventDetails,
        #[serde(default)]
        status: Option<EventStatus>,
    },
    UpdateDate {
        series_id: String,
        original_start: String,
        time: CalendarEventTime,
        details: CalendarEventDetails,
        #[serde(default)]
        status: Option<EventStatus>,
    },
    Sharing {
        event_id: String,
        visibility: String,
        attendees: Vec<Value>,
    },
    Delete {
        event_id: String,
    },
    DeleteDate {
        series_id: String,
        original_start: String,
    },
    Move {
        event_id: String,
        calendar_id: String,
    },
}

const VISIBILITIES: [&str; 4] = ["default", "public", "private", "confidential"];
const MAX_ATTENDEES: usize = 500;

/// The one request a write needs, and the calendar to pull after it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WritePlan {
    pub calendar: MirrorCalendar,
    pub method: String,
    pub url: String,
    pub body: Option<Value>,
    pub also_pull: Option<MirrorCalendar>,
}

fn find_calendar(storage: &dyn WorkspaceStorage, id: &str) -> Result<MirrorCalendar, String> {
    for connection in storage
        .calendar_connections()
        .map_err(|error| error.to_string())?
    {
        if let Some(found) = storage
            .mirror_calendars(&connection.id)
            .map_err(|error| error.to_string())?
            .into_iter()
            .find(|calendar| calendar.id == id)
        {
            return Ok(found);
        }
    }
    Err("That Google calendar is no longer connected.".into())
}

/// Who sees a Google event and who is invited to it.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GoogleSharing {
    pub visibility: String,
    pub attendees: Vec<Value>,
}

fn check_sharing(visibility: &str, attendees: &[Value]) -> Result<(), String> {
    if !VISIBILITIES.contains(&visibility) {
        return Err("Choose who can see the event.".into());
    }
    if attendees.len() > MAX_ATTENDEES {
        return Err(format!("An event has at most {MAX_ATTENDEES} guests."));
    }
    if attendees.iter().any(|attendee| {
        attendee
            .get("email")
            .and_then(Value::as_str)
            .is_none_or(|email| !email.contains('@'))
    }) {
        return Err("Every guest needs an email address.".into());
    }
    Ok(())
}

const GONE: &str = "That event is no longer in Google Calendar.";

fn instance(
    storage: &dyn WorkspaceStorage,
    series_id: &str,
    original_start: &str,
) -> Result<(MirrorCalendar, String), String> {
    let reference = storage
        .mirror_event_ref(series_id)
        .map_err(|error| error.to_string())?
        .ok_or(GONE)?;
    let detail = storage
        .read_calendar_event(series_id)
        .map_err(|error| error.to_string())?
        .ok_or(GONE)?;
    let calendar = find_calendar(storage, &reference.calendar_id)?;
    let id = instance_id(
        &reference.remote_id,
        original_start,
        &detail.event.time.start,
    )
    .ok_or("That date cannot be found in the series.")?;
    Ok((calendar, id))
}

/// Turns a change into its Google request, reading the mirror for ids.
pub fn plan_write(
    storage: &dyn WorkspaceStorage,
    change: GoogleCalendarWrite,
) -> Result<WritePlan, String> {
    let mut also_pull = None;
    let (calendar, method, path, body) = match change {
        GoogleCalendarWrite::Create {
            calendar_id,
            time,
            details,
            status,
            sharing,
        } => {
            let calendar = find_calendar(storage, &calendar_id)?;
            let mut body = google_body(
                &time,
                &details,
                status.unwrap_or(EventStatus::Confirmed),
                &calendar.default_zone,
                true,
            );
            let mut path = String::new();
            if let Some(sharing) = sharing {
                check_sharing(&sharing.visibility, &sharing.attendees)?;
                body["visibility"] = Value::from(sharing.visibility);
                if !sharing.attendees.is_empty() {
                    body["attendees"] = Value::from(sharing.attendees);
                    path = "?sendUpdates=all".into();
                }
            }
            (calendar, "POST", path, Some(body))
        }
        GoogleCalendarWrite::Update {
            event_id,
            time,
            details,
            status,
        } => {
            let reference = storage
                .mirror_event_ref(&event_id)
                .map_err(|error| error.to_string())?
                .ok_or(GONE)?;
            let detail = storage
                .read_calendar_event(&event_id)
                .map_err(|error| error.to_string())?
                .ok_or(GONE)?;
            let calendar = find_calendar(storage, &reference.calendar_id)?;
            let body = google_body(
                &time.unwrap_or(detail.event.time),
                &details,
                status.unwrap_or(detail.event.status.status),
                &calendar.default_zone,
                reference.series_remote_id.is_none(),
            );
            (
                calendar,
                "PATCH",
                format!("/{}", encode(&reference.remote_id)),
                Some(body),
            )
        }
        GoogleCalendarWrite::UpdateDate {
            series_id,
            original_start,
            time,
            details,
            status,
        } => {
            let (calendar, id) = instance(storage, &series_id, &original_start)?;
            let body = google_body(
                &time,
                &details,
                status.unwrap_or(EventStatus::Confirmed),
                &calendar.default_zone,
                false,
            );
            (calendar, "PATCH", format!("/{}", encode(&id)), Some(body))
        }
        GoogleCalendarWrite::Delete { event_id } => {
            let reference = storage
                .mirror_event_ref(&event_id)
                .map_err(|error| error.to_string())?
                .ok_or(GONE)?;
            let calendar = find_calendar(storage, &reference.calendar_id)?;
            (
                calendar,
                "DELETE",
                format!("/{}", encode(&reference.remote_id)),
                None,
            )
        }
        GoogleCalendarWrite::DeleteDate {
            series_id,
            original_start,
        } => {
            let (calendar, id) = instance(storage, &series_id, &original_start)?;
            (calendar, "DELETE", format!("/{}", encode(&id)), None)
        }
        GoogleCalendarWrite::Sharing {
            event_id,
            visibility,
            attendees,
        } => {
            check_sharing(&visibility, &attendees)?;
            let reference = storage
                .mirror_event_ref(&event_id)
                .map_err(|error| error.to_string())?
                .ok_or(GONE)?;
            let calendar = find_calendar(storage, &reference.calendar_id)?;
            (
                calendar,
                "PATCH",
                format!("/{}?sendUpdates=all", encode(&reference.remote_id)),
                Some(serde_json::json!({ "visibility": visibility, "attendees": attendees })),
            )
        }
        GoogleCalendarWrite::Move {
            event_id,
            calendar_id,
        } => {
            let reference = storage
                .mirror_event_ref(&event_id)
                .map_err(|error| error.to_string())?
                .ok_or(GONE)?;
            let calendar = find_calendar(storage, &reference.calendar_id)?;
            let destination = find_calendar(storage, &calendar_id)?;
            if destination.connection_id != calendar.connection_id {
                return Err("Google moves events only between calendars of one account.".into());
            }
            if destination.access == "reader" {
                return Err("That Google calendar is read-only.".into());
            }
            let path = format!(
                "/{}/move?destination={}",
                encode(&reference.remote_id),
                encode(&destination.remote_id)
            );
            also_pull = Some(destination);
            (calendar, "POST", path, None)
        }
    };
    if calendar.access == "reader" {
        return Err("This Google calendar is read-only.".into());
    }
    let url = format!(
        "{GOOGLE_API}/calendars/{}/events{path}",
        encode(&calendar.remote_id)
    );
    Ok(WritePlan {
        calendar,
        method: method.into(),
        url,
        body,
        also_pull,
    })
}

/// The request that reads one event as Google stores it, with its organizer,
/// guests and visibility.
pub fn plan_read(storage: &dyn WorkspaceStorage, event_id: &str) -> Result<WritePlan, String> {
    let reference = storage
        .mirror_event_ref(event_id)
        .map_err(|error| error.to_string())?
        .ok_or(GONE)?;
    let calendar = find_calendar(storage, &reference.calendar_id)?;
    let url = format!(
        "{GOOGLE_API}/calendars/{}/events/{}",
        encode(&calendar.remote_id),
        encode(&reference.remote_id)
    );
    Ok(WritePlan {
        calendar,
        method: "GET".into(),
        url,
        body: None,
        also_pull: None,
    })
}

/// The split of the series `series_id` at the date `at`, read from storage.
pub fn plan_split(
    storage: &dyn WorkspaceStorage,
    series_id: &str,
    at: &str,
    tail: CalendarEvent,
    now: i64,
) -> Result<SplitCalendarSeries, String> {
    let detail = storage
        .read_calendar_event(series_id)
        .map_err(|error| error.to_string())?
        .ok_or("That event no longer exists.")?;
    split_series(&detail, at, tail, now)
}

/// Stores the calendars an account lists and returns them with their sync
/// tokens, ready to pull.
pub fn apply_calendar_list(
    storage: &dyn WorkspaceStorage,
    connection_id: &str,
    items: &[Value],
    now: i64,
) -> Result<Vec<MirrorCalendar>, String> {
    let calendars: Vec<MirrorCalendar> = items
        .iter()
        .filter_map(|item| serde_json::from_value::<GoogleCalendarEntry>(item.clone()).ok())
        .filter_map(|entry| mirror_calendar(connection_id, &entry))
        .collect();
    storage
        .replace_mirror_calendars(connection_id, &calendars, now)
        .map_err(|error| error.to_string())?;
    storage
        .mirror_calendars(connection_id)
        .map_err(|error| error.to_string())
}

/// The events request of a pull: incremental with a sync token, else full.
pub fn events_url(calendar: &MirrorCalendar, incremental: bool) -> String {
    let base = format!(
        "{GOOGLE_API}/calendars/{}/events?maxResults=2500",
        encode(&calendar.remote_id)
    );
    match (&calendar.sync_token, incremental) {
        (Some(token), true) => format!("{base}&syncToken={}", encode(token)),
        _ => base,
    }
}

/// Applies one pulled page of a calendar to the mirror.
pub fn apply_events(
    storage: &dyn WorkspaceStorage,
    calendar: &MirrorCalendar,
    full: bool,
    items: &[Value],
    sync_token: Option<String>,
    now: i64,
) -> Result<(), String> {
    let mut events = Vec::new();
    let mut removed = Vec::new();
    for item in items {
        let Ok(event) = serde_json::from_value::<GoogleEvent>(item.clone()) else {
            continue;
        };
        match pulled_event(&event, &calendar.id, &calendar.default_zone, now) {
            Some(Pulled::Upsert(mirror)) => events.push(*mirror),
            Some(Pulled::Remove(remote)) => removed.push(remote),
            None => {}
        }
    }
    storage
        .apply_mirror_page(&MirrorPage {
            calendar_id: calendar.id.clone(),
            full,
            events,
            removed,
            sync_token,
        })
        .map_err(|error| error.to_string())
}
