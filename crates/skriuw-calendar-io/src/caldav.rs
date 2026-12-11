use std::collections::HashMap;

use sha2::{Digest, Sha256};
use skriuw_domain::{
    CalendarEvent, CalendarEventDetails, CalendarEventLink, CalendarEventStatus, CalendarEventTime,
    EventStatus, MirrorCalendar, MirrorEvent, Transparency,
};
use skriuw_ical::{
    EditOptions, EventChange, EventTarget, Limits, Stamp, Status, TimeChange,
    Transparency as IcalTransparency, parse,
};
use skriuw_storage::WorkspaceStorage;

use crate::{GoogleCalendarWrite, calendar_local_id, file_from_events, nearest_color};

pub const ICLOUD_CALDAV: &str = "https://caldav.icloud.com/";

/// One `response` of a WebDAV multistatus, its properties by local name.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DavResponse {
    pub href: String,
    pub found: bool,
    pub props: HashMap<String, String>,
    pub resource_types: Vec<String>,
    pub components: Vec<String>,
    pub privileges: Vec<String>,
}

fn names_under(node: roxmltree::Node<'_, '_>, parent: &str) -> Vec<String> {
    node.descendants()
        .filter(|child| child.tag_name().name() == parent)
        .flat_map(|child| child.descendants().skip(1))
        .filter(roxmltree::Node::is_element)
        .map(|child| {
            child
                .attribute("name")
                .unwrap_or_else(|| child.tag_name().name())
                .to_owned()
        })
        .collect()
}

/// The responses of a WebDAV multistatus body. Properties that hold an
/// `href` keep that href as their text.
pub fn parse_multistatus(xml: &str) -> Result<Vec<DavResponse>, String> {
    let document = roxmltree::Document::parse(xml)
        .map_err(|error| format!("The calendar server answered something unreadable: {error}"))?;
    let mut responses = Vec::new();
    for response in document
        .descendants()
        .filter(|node| node.tag_name().name() == "response")
    {
        let mut entry = DavResponse {
            href: response
                .children()
                .find(|node| node.tag_name().name() == "href")
                .and_then(|node| node.text())
                .unwrap_or_default()
                .trim()
                .to_owned(),
            ..DavResponse::default()
        };
        for propstat in response
            .children()
            .filter(|node| node.tag_name().name() == "propstat")
        {
            let ok = propstat
                .children()
                .find(|node| node.tag_name().name() == "status")
                .and_then(|node| node.text())
                .is_some_and(|status| status.contains(" 200 "));
            if !ok {
                continue;
            }
            entry.found = true;
            let Some(prop) = propstat
                .children()
                .find(|node| node.tag_name().name() == "prop")
            else {
                continue;
            };
            for property in prop.children().filter(roxmltree::Node::is_element) {
                let name = property.tag_name().name().to_owned();
                let text = property
                    .descendants()
                    .find(|node| node.tag_name().name() == "href")
                    .and_then(|node| node.text())
                    .or_else(|| property.text())
                    .unwrap_or_default()
                    .trim()
                    .to_owned();
                entry.props.insert(name, text);
            }
            entry
                .resource_types
                .extend(names_under(prop, "resourcetype"));
            entry
                .components
                .extend(names_under(prop, "supported-calendar-component-set"));
            entry
                .privileges
                .extend(names_under(prop, "current-user-privilege-set"));
        }
        responses.push(entry);
    }
    Ok(responses)
}

/// An href made absolute against the URL that answered.
pub fn absolute(base: &str, href: &str) -> String {
    if href.starts_with("http://") || href.starts_with("https://") {
        return href.to_owned();
    }
    let origin_end = base
        .find("://")
        .and_then(|at| base[at + 3..].find('/').map(|slash| at + 3 + slash))
        .unwrap_or(base.len());
    format!("{}{}", &base[..origin_end], href)
}

pub const PRINCIPAL_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>"#;
pub const HOME_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>"#;
pub const CALENDARS_BODY: &str = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:displayname/><d:resourcetype/><d:current-user-privilege-set/><c:supported-calendar-component-set/><c:calendar-timezone/><cs:getctag/><a:calendar-color/></d:prop></d:propfind>"#;

/// The REPORT that reads every event of a calendar that takes place from a
/// year before `now` on.
pub fn events_query(now: i64) -> String {
    let from = skriuw_recurrence::wall_in_zone(now - 365 * 86_400_000, "UTC")
        .map(|wall| format!("{}Z", wall.to_string().replace(['-', ':'], "")))
        .unwrap_or_else(|_| "20000101T000000Z".into());
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?><c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="{from}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>"#
    )
}

fn zone_of(text: &str) -> Option<String> {
    let id = text
        .lines()
        .find_map(|line| line.trim().strip_prefix("TZID:"))?
        .trim();
    match skriuw_recurrence::canonical_zone(id) {
        skriuw_recurrence::ZoneName::Iana(zone)
        | skriuw_recurrence::ZoneName::WindowsMapped(zone) => Some(zone),
        skriuw_recurrence::ZoneName::Unknown => None,
    }
}

/// A calendar of the home listing, or `None` for anything that holds no
/// events. The ctag of the listing goes out beside it.
pub fn caldav_calendar(
    connection_id: &str,
    home: &str,
    response: &DavResponse,
) -> Option<(MirrorCalendar, String)> {
    if !response.found
        || !response
            .resource_types
            .iter()
            .any(|kind| kind == "calendar")
        || !(response.components.is_empty()
            || response.components.iter().any(|name| name == "VEVENT"))
    {
        return None;
    }
    let url = absolute(home, &response.href);
    let writable = response.privileges.is_empty()
        || response
            .privileges
            .iter()
            .any(|name| matches!(name.as_str(), "write" | "write-content" | "all"));
    let color = response
        .props
        .get("calendar-color")
        .map(|color| color.get(..7).unwrap_or(color).to_owned());
    let calendar = MirrorCalendar {
        id: calendar_local_id(connection_id, &url),
        connection_id: connection_id.to_owned(),
        remote_id: url,
        name: response
            .props
            .get("displayname")
            .filter(|name| !name.is_empty())
            .cloned()
            .unwrap_or_else(|| "Calendar".into()),
        color: nearest_color(color.as_deref()).to_owned(),
        access: if writable { "owner" } else { "reader" }.to_owned(),
        default_zone: response
            .props
            .get("calendar-timezone")
            .and_then(|text| zone_of(text))
            .unwrap_or_else(|| "UTC".into()),
        sync_token: None,
    };
    let ctag = response.props.get("getctag").cloned().unwrap_or_default();
    Some((calendar, ctag))
}

fn short_hash(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .take(10)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// The events of one calendar resource, with ids that stay the same across
/// pulls: the master by its href and UID, an override by its master and date.
pub fn caldav_events(
    calendar_id: &str,
    href: &str,
    etag: Option<&str>,
    ics: &str,
    now: i64,
) -> Vec<MirrorEvent> {
    let mut counter = 0_u32;
    let Ok(events) = crate::events_from_file(ics.as_bytes(), now, || {
        counter += 1;
        format!("tmp{counter}")
    }) else {
        return Vec::new();
    };
    let masters: HashMap<String, String> = events
        .iter()
        .filter(|event| event.series_id.is_none())
        .map(|event| {
            (
                event.id.clone(),
                format!(
                    "{calendar_id}-a{}",
                    short_hash(&format!("{href}\n{}", event.uid))
                ),
            )
        })
        .collect();
    events
        .into_iter()
        .filter_map(|mut event| {
            let remote_id = match (&event.series_id, &event.original_start) {
                (Some(series), Some(key)) => {
                    let master = masters.get(series)?.clone();
                    event.id = format!("{master}-r{}", short_hash(key));
                    event.series_id = Some(master);
                    format!("{href}#{key}")
                }
                (None, _) => {
                    event.id = masters.get(&event.id)?.clone();
                    href.to_owned()
                }
                _ => return None,
            };
            event.calendar_id = calendar_id.to_owned();
            Some(MirrorEvent {
                event,
                remote_id,
                remote_etag: etag.map(str::to_owned),
            })
        })
        .collect()
}

/// What one CalDAV change does to the server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaldavPlan {
    Create {
        calendar: MirrorCalendar,
        href: String,
        body: String,
    },
    Edit {
        calendar: MirrorCalendar,
        href: String,
        edit: Box<CaldavEdit>,
    },
    Delete {
        calendar: MirrorCalendar,
        href: String,
    },
}

impl CaldavPlan {
    pub fn calendar(&self) -> &MirrorCalendar {
        match self {
            Self::Create { calendar, .. }
            | Self::Edit { calendar, .. }
            | Self::Delete { calendar, .. } => calendar,
        }
    }
}

/// A change made inside the stored resource, which keeps every line Skriuw
/// does not touch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CaldavEdit {
    Event {
        uid: String,
        original_start: Option<String>,
        change: EventChange,
    },
    AddOverride {
        uid: String,
        original_start: String,
        change: EventChange,
    },
    RemoveDate {
        uid: String,
        original_start: String,
    },
}

const GONE: &str = "That event is no longer in this calendar.";

fn change_of(
    details: &CalendarEventDetails,
    time: Option<&CalendarEventTime>,
    status: Option<EventStatus>,
    with_rule: bool,
) -> EventChange {
    EventChange {
        title: Some(details.title.clone()),
        location: Some(details.location.clone()),
        description: Some(details.description.clone()),
        time: time.map(|time| TimeChange {
            start: time.start.clone(),
            end: time.end.clone(),
            rrule: with_rule.then(|| time.rrule.clone()),
        }),
        status: status.map(|status| match status {
            EventStatus::Confirmed => Status::Confirmed,
            EventStatus::Tentative => Status::Tentative,
            EventStatus::Cancelled => Status::Cancelled,
        }),
        transparency: Some(match details.transparency {
            Transparency::Free => IcalTransparency::Free,
            Transparency::Busy => IcalTransparency::Busy,
        }),
        reminders: None,
    }
}

fn href_of(remote_id: &str) -> String {
    remote_id
        .split_once('#')
        .map_or(remote_id, |(href, _)| href)
        .to_owned()
}

/// Turns a change on an Apple or other CalDAV calendar into its request.
/// `new_uid` names a created event and its file.
pub fn plan_caldav_write(
    storage: &dyn WorkspaceStorage,
    calendar: MirrorCalendar,
    change: GoogleCalendarWrite,
    new_uid: &str,
    now: i64,
) -> Result<CaldavPlan, String> {
    if calendar.access == "reader" {
        return Err("This calendar is read-only.".into());
    }
    let read = |event_id: &str| -> Result<(String, CalendarEvent), String> {
        let reference = storage
            .mirror_event_ref(event_id)
            .map_err(|error| error.to_string())?
            .ok_or(GONE)?;
        let detail = storage
            .read_calendar_event(event_id)
            .map_err(|error| error.to_string())?
            .ok_or(GONE)?;
        Ok((href_of(&reference.remote_id), detail.event))
    };
    Ok(match change {
        GoogleCalendarWrite::Create {
            time,
            details,
            status,
            sharing,
            ..
        } => {
            if sharing.is_some_and(|sharing| !sharing.attendees.is_empty()) {
                return Err("Guests can be invited from Skriuw in Google calendars only.".into());
            }
            let event = CalendarEvent {
                id: new_uid.to_owned(),
                calendar_id: calendar.id.clone(),
                uid: new_uid.to_owned(),
                series_id: None,
                original_start: None,
                split_from: None,
                time,
                details,
                status: CalendarEventStatus {
                    status: status.unwrap_or(EventStatus::Confirmed),
                },
                link: CalendarEventLink {
                    note_id: None,
                    task_id: None,
                },
                created_at: now,
                updated_at: now,
            };
            let base = calendar.remote_id.trim_end_matches('/').to_owned();
            CaldavPlan::Create {
                href: format!("{base}/{new_uid}.ics"),
                body: file_from_events(&calendar.name, &[event], now),
                calendar,
            }
        }
        GoogleCalendarWrite::Update {
            event_id,
            time,
            details,
            status,
        } => {
            let (href, event) = read(&event_id)?;
            let override_date = event.series_id.is_some();
            CaldavPlan::Edit {
                calendar,
                href,
                edit: Box::new(CaldavEdit::Event {
                    uid: event.uid,
                    original_start: event.original_start,
                    change: change_of(&details, time.as_ref(), status, !override_date),
                }),
            }
        }
        GoogleCalendarWrite::UpdateDate {
            series_id,
            original_start,
            time,
            details,
            status,
        } => {
            let (href, event) = read(&series_id)?;
            CaldavPlan::Edit {
                calendar,
                href,
                edit: Box::new(CaldavEdit::AddOverride {
                    uid: event.uid,
                    original_start,
                    change: change_of(&details, Some(&time), status, false),
                }),
            }
        }
        GoogleCalendarWrite::Delete { event_id } => {
            let (href, event) = read(&event_id)?;
            match event.original_start {
                Some(original_start) if event.series_id.is_some() => CaldavPlan::Edit {
                    calendar,
                    href,
                    edit: Box::new(CaldavEdit::RemoveDate {
                        uid: event.uid,
                        original_start,
                    }),
                },
                _ => CaldavPlan::Delete { calendar, href },
            }
        }
        GoogleCalendarWrite::DeleteDate {
            series_id,
            original_start,
        } => {
            let (href, event) = read(&series_id)?;
            CaldavPlan::Edit {
                calendar,
                href,
                edit: Box::new(CaldavEdit::RemoveDate {
                    uid: event.uid,
                    original_start,
                }),
            }
        }
        GoogleCalendarWrite::Sharing { .. } => {
            return Err("Guests can be invited from Skriuw in Google calendars only.".into());
        }
        GoogleCalendarWrite::Move { .. } => {
            return Err("This calendar moves an event by copying it. Try again.".into());
        }
    })
}

/// Applies an edit to the resource as the server stores it. `callers` are
/// the addresses of the account, which may edit events it organized.
pub fn apply_caldav_edit(
    ics: &[u8],
    edit: &CaldavEdit,
    callers: &[String],
    now: i64,
) -> Result<String, String> {
    let mut document = parse(ics, &Limits::default()).map_err(|error| error.to_string())?;
    let options = EditOptions {
        callers: callers.to_vec(),
        allow_reset: true,
    };
    let stamp = Stamp::at(now);
    match edit {
        CaldavEdit::Event {
            uid,
            original_start,
            change,
        } => document.edit(
            &EventTarget {
                uid: uid.clone(),
                original_start: original_start.clone(),
            },
            change,
            &options,
            &stamp,
        ),
        CaldavEdit::AddOverride {
            uid,
            original_start,
            change,
        } => document.add_override(uid, original_start, change, &options, &stamp),
        CaldavEdit::RemoveDate {
            uid,
            original_start,
        } => document.remove_occurrence(uid, original_start, &options, &stamp),
    }
    .map_err(|error| match error {
        skriuw_ical::EditError::NotOrganizer => {
            "Someone else organizes this event, so only they can change it.".to_owned()
        }
        other => other.to_string(),
    })?;
    Ok(String::from_utf8_lossy(&document.write()).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    const LISTING: &str = r#"<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/">
 <d:response><d:href>/123/calendars/</d:href>
  <d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
 <d:response><d:href>/123/calendars/home/</d:href>
  <d:propstat><d:prop>
   <d:displayname>Home</d:displayname>
   <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
   <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
   <d:current-user-privilege-set><d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>
   <cs:getctag>HwoQEgwAAA</cs:getctag>
   <a:calendar-color>#34AADCFF</a:calendar-color>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
  <d:propstat><d:prop><c:calendar-timezone/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>
 </d:response>
 <d:response><d:href>/123/calendars/tasks/</d:href>
  <d:propstat><d:prop>
   <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
   <c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>
 </d:response>
</d:multistatus>"#;

    const SERIES: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Apple Inc.//iCloud//EN\r\n\
BEGIN:VEVENT\r\nUID:standup@icloud\r\nDTSTAMP:20261201T000000Z\r\n\
DTSTART;TZID=Europe/Amsterdam:20261201T090000\r\nDTEND;TZID=Europe/Amsterdam:20261201T093000\r\n\
RRULE:FREQ=WEEKLY;COUNT=4\r\nSUMMARY:Standup\r\nX-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC\r\nEND:VEVENT\r\n\
BEGIN:VEVENT\r\nUID:standup@icloud\r\nDTSTAMP:20261201T000000Z\r\n\
RECURRENCE-ID;TZID=Europe/Amsterdam:20261208T090000\r\n\
DTSTART;TZID=Europe/Amsterdam:20261208T110000\r\nDTEND;TZID=Europe/Amsterdam:20261208T113000\r\n\
SUMMARY:Standup moved\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn the_home_listing_keeps_event_calendars() {
        let responses = parse_multistatus(LISTING).expect("xml");
        let calendars: Vec<_> = responses
            .iter()
            .filter_map(|response| {
                caldav_calendar(
                    "c1",
                    "https://p1-caldav.icloud.com/123/calendars/",
                    response,
                )
            })
            .collect();
        assert_eq!(calendars.len(), 1);
        let (calendar, ctag) = &calendars[0];
        assert_eq!(calendar.name, "Home");
        assert_eq!(
            calendar.remote_id,
            "https://p1-caldav.icloud.com/123/calendars/home/"
        );
        assert_eq!(calendar.access, "owner");
        assert_eq!(calendar.color, "blue");
        assert_eq!(ctag, "HwoQEgwAAA");
    }

    #[test]
    fn a_resource_maps_to_stable_ids() {
        let events = caldav_events(
            "gc1",
            "/123/calendars/home/a.ics",
            Some("\"e1\""),
            SERIES,
            5,
        );
        assert_eq!(events.len(), 2);
        let again = caldav_events(
            "gc1",
            "/123/calendars/home/a.ics",
            Some("\"e2\""),
            SERIES,
            9,
        );
        assert_eq!(events[0].event.id, again[0].event.id);
        assert_eq!(
            events[1].event.series_id.as_deref(),
            Some(events[0].event.id.as_str())
        );
        assert_eq!(events[0].remote_id, "/123/calendars/home/a.ics");
        assert_eq!(
            events[1].remote_id,
            "/123/calendars/home/a.ics#2026-12-08T09:00:00"
        );
    }

    #[test]
    fn edits_keep_lines_skriuw_does_not_know() {
        let removed = apply_caldav_edit(
            SERIES.as_bytes(),
            &CaldavEdit::RemoveDate {
                uid: "standup@icloud".into(),
                original_start: "2026-12-08T09:00:00".into(),
            },
            &[],
            5,
        )
        .expect("edit");
        assert!(removed.contains("EXDATE;TZID=Europe/Amsterdam:20261208T090000"));
        assert!(!removed.contains("Standup moved"));
        assert!(removed.contains("X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC"));
        let renamed = apply_caldav_edit(
            SERIES.as_bytes(),
            &CaldavEdit::Event {
                uid: "standup@icloud".into(),
                original_start: None,
                change: EventChange {
                    title: Some("Daily".into()),
                    ..EventChange::default()
                },
            },
            &[],
            5,
        )
        .expect("edit");
        assert!(renamed.contains("SUMMARY:Daily"));
        assert!(renamed.contains("SUMMARY:Standup moved"));
        assert!(events_query(1_796_000_000_000).contains(r#"start="2025"#));
        assert_eq!(
            absolute("https://caldav.icloud.com/", "/123/principal/"),
            "https://caldav.icloud.com/123/principal/"
        );
    }
}
