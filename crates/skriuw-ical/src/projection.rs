use std::collections::BTreeMap;

use skriuw_recurrence::{
    DateKey, EventTime, LocalDateTime, RuleText, ZoneName, canonical_zone, parse_rule, to_utc_ms,
};

use crate::{
    document::{Component, Document},
    line::Property,
    text::unescape_text,
    value::{RawTime, duration_seconds, key_in_frame, local_from_ms, raw_times},
};

const MAX_ALL_DAY_REMINDER_AFTER_MINUTES: i64 = 1_440;
const MAX_REMINDER_MINUTES: i64 = 40_320;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Confirmed,
    Tentative,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Transparency {
    Busy,
    Free,
}

/// What projection could not carry over faithfully. The text stays in the
/// document either way.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Unsupported {
    /// Neither DTEND nor DURATION: the writer adds DTEND on the next edit.
    MissingEnd,
    /// A rule the engine does not compute, or more than one rule.
    Rule,
    /// `RANGE=THISANDFUTURE` on a RECURRENCE-ID, read but not editable.
    ThisAndFuture,
    /// A zone that matches no IANA zone. Shown as floating, time not editable.
    CustomZone(String),
}

/// One VEVENT in canonical terms.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Projection {
    pub uid: String,
    pub original_start: Option<String>,
    pub start: EventTime,
    pub end: EventTime,
    pub rrule: Option<String>,
    pub rdates: Vec<String>,
    pub exdates: Vec<String>,
    pub title: String,
    pub location: String,
    pub description: String,
    pub status: Status,
    pub transparency: Transparency,
    pub reminders: Vec<i64>,
    pub organizer: Option<String>,
    pub attendees: Vec<String>,
    pub organized_by_other: bool,
    pub sequence: u32,
    pub last_modified: Option<i64>,
    pub unsupported: Vec<Unsupported>,
}

/// How a TZID of this document maps to a zone.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ZoneResolution {
    Iana(String),
    Custom(String),
}

/// Resolves the TZIDs a document uses: an IANA id as is, the last two path
/// segments of an id such as `/freeassociation.sourceforge.net/Europe/Amsterdam`,
/// a Windows name, or Exchange's own id for UTC. Anything else is custom.
#[must_use]
pub fn resolve_zone(tzid: &str) -> ZoneResolution {
    if tzid.eq_ignore_ascii_case("tzone://Microsoft/Utc") {
        return ZoneResolution::Iana("UTC".into());
    }
    let segments: Vec<&str> = tzid.rsplit('/').take(2).collect();
    let tail = (segments.len() == 2).then(|| format!("{}/{}", segments[1], segments[0]));
    for candidate in std::iter::once(tzid.to_owned()).chain(tail) {
        match canonical_zone(&candidate) {
            ZoneName::Iana(zone) | ZoneName::WindowsMapped(zone) => {
                return ZoneResolution::Iana(zone);
            }
            ZoneName::Unknown => {}
        }
    }
    ZoneResolution::Custom(tzid.into())
}

/// A VEVENT of a document, master or override.
#[derive(Debug, Clone, Copy)]
pub struct EventRef<'a> {
    pub(crate) document: &'a Document,
    pub(crate) component: &'a Component,
}

impl<'a> EventRef<'a> {
    pub(crate) fn properties(&self) -> impl Iterator<Item = &'a Property> + 'a {
        let document = self.document;
        self.component
            .properties
            .iter()
            .filter_map(move |id| document.property(*id))
    }

    pub(crate) fn first(&self, name: &str) -> Option<&'a Property> {
        self.properties().find(|property| property.name == name)
    }

    #[must_use]
    pub fn uid(&self) -> String {
        self.first("UID")
            .map(|property| property.value_text().trim().to_owned())
            .unwrap_or_default()
    }

    #[must_use]
    pub fn component(&self) -> &'a Component {
        self.component
    }

    /// The date an override replaces, as its series writes it. The override
    /// may have moved to another zone or become an all-day event, so its own
    /// start cannot tell.
    #[must_use]
    pub fn original_start_in(&self, series_start: &EventTime) -> Option<String> {
        let property = self.first("RECURRENCE-ID")?;
        let raw = raw_times(property).into_iter().next()?;
        let at = event_time(property, &mut Vec::new());
        let elsewhere = match (&at, series_start) {
            (Some(EventTime::Zoned { tz, .. }), EventTime::Zoned { tz: series_tz, .. }) => {
                tz != series_tz
            }
            (Some(EventTime::Zoned { .. }), EventTime::Utc { .. }) => true,
            _ => false,
        };
        if elsewhere {
            let utc = to_utc_ms(at.as_ref()?, "UTC").ok()?.utc_ms();
            return key_in_frame(&RawTime::Utc(local_from_ms(utc)), series_start);
        }
        key_in_frame(&raw, series_start)
    }
}

impl Document {
    /// Every VEVENT, masters and overrides, in document order.
    pub fn events(&self) -> impl Iterator<Item = EventRef<'_>> {
        self.components
            .iter()
            .filter(|calendar| calendar.name == "VCALENDAR")
            .flat_map(|calendar| calendar.children.iter())
            .filter(|component| component.name == "VEVENT")
            .map(move |component| EventRef {
                document: self,
                component,
            })
    }
}

fn mailto(property: &Property) -> String {
    let value = property.value_text();
    let trimmed = value.trim();
    trimmed
        .strip_prefix("mailto:")
        .or_else(|| trimmed.strip_prefix("MAILTO:"))
        .unwrap_or(trimmed)
        .to_ascii_lowercase()
}

pub(crate) fn event_time(
    property: &Property,
    unsupported: &mut Vec<Unsupported>,
) -> Option<EventTime> {
    let raw = raw_times(property).into_iter().next()?;
    Some(match raw {
        RawTime::Date(date) => EventTime::Date {
            date: DateKey::parse(&date).ok()?,
        },
        RawTime::Utc(local) => EventTime::Utc {
            local: LocalDateTime::parse(&local).ok()?,
        },
        RawTime::Local(local) => {
            let local = LocalDateTime::parse(&local).ok()?;
            match property.param("TZID").map(|param| param.values.join(",")) {
                None => EventTime::Floating { local },
                Some(tzid) => match resolve_zone(&tzid) {
                    ZoneResolution::Iana(tz) => EventTime::Zoned {
                        local,
                        tz: tz.into(),
                    },
                    ZoneResolution::Custom(tzid) => {
                        unsupported.push(Unsupported::CustomZone(tzid));
                        EventTime::Floating { local }
                    }
                },
            }
        }
    })
}

fn end_after(start: &EventTime, seconds: i64) -> Option<EventTime> {
    let shift = |key: String, date: bool| {
        crate::value::key_seconds(&key).map(|at| crate::value::key_from_seconds(at + seconds, date))
    };
    Some(match start {
        EventTime::Date { date } => EventTime::Date {
            date: DateKey::parse(&shift(date.to_string(), true)?).ok()?,
        },
        EventTime::Floating { local } => EventTime::Floating {
            local: LocalDateTime::parse(&shift(local.to_string(), false)?).ok()?,
        },
        EventTime::Zoned { local, tz } => EventTime::Zoned {
            local: LocalDateTime::parse(&shift(local.to_string(), false)?).ok()?,
            tz: tz.clone(),
        },
        EventTime::Utc { local } => EventTime::Utc {
            local: LocalDateTime::parse(&shift(local.to_string(), false)?).ok()?,
        },
    })
}

fn reminder(alarm: &Component, document: &Document, all_day: bool) -> Option<i64> {
    let property = |name: &str| {
        alarm
            .properties
            .iter()
            .filter_map(|id| document.property(*id))
            .find(|property| property.name == name)
    };
    let action = property("ACTION")?.value_text();
    if !action.trim().eq_ignore_ascii_case("DISPLAY") {
        return None;
    }
    let trigger = property("TRIGGER")?;
    let related_end = trigger
        .param("RELATED")
        .is_some_and(|param| param.raw.eq_ignore_ascii_case("END"));
    let is_datetime = trigger
        .param("VALUE")
        .is_some_and(|param| param.raw.eq_ignore_ascii_case("DATE-TIME"));
    if related_end || is_datetime {
        return None;
    }
    let seconds = duration_seconds(trigger.value_text().trim())?;
    if seconds % 60 != 0 {
        return None;
    }
    let minutes = -seconds / 60;
    let lowest = if all_day {
        -MAX_ALL_DAY_REMINDER_AFTER_MINUTES
    } else {
        0
    };
    (lowest..=MAX_REMINDER_MINUTES)
        .contains(&minutes)
        .then_some(minutes)
}

fn utc_ms(property: &Property) -> Option<i64> {
    match raw_times(property).into_iter().next()? {
        RawTime::Utc(local) | RawTime::Local(local) => {
            crate::value::key_seconds(&local).map(|seconds| seconds * 1_000)
        }
        RawTime::Date(_) => None,
    }
}

/// Projects one VEVENT, or `None` when it has no readable DTSTART. `callers`
/// are the lowercase addresses of the person reading, to tell whether someone
/// else organized the event.
#[must_use]
pub fn project(event: &EventRef<'_>, callers: &[&str]) -> Option<Projection> {
    let mut unsupported = Vec::new();
    let start = event_time(event.first("DTSTART")?, &mut unsupported)?;
    let all_day = matches!(start, EventTime::Date { .. });
    let end = match (event.first("DTEND"), event.first("DURATION")) {
        (Some(property), _) => event_time(property, &mut unsupported),
        (None, Some(duration)) => duration_seconds(duration.value_text().trim())
            .and_then(|seconds| end_after(&start, seconds)),
        (None, None) => {
            unsupported.push(Unsupported::MissingEnd);
            end_after(&start, if all_day { 86_400 } else { 0 })
        }
    }
    .unwrap_or_else(|| start.clone());
    let rules: Vec<_> = event
        .properties()
        .filter(|property| property.name == "RRULE")
        .collect();
    let rrule = rules
        .first()
        .map(|rule| rule.value_text().trim().to_owned());
    let computable = rrule
        .as_deref()
        .is_none_or(|rule| matches!(parse_rule(rule), Ok(RuleText::Computable(_))));
    if rules.len() > 1 || !computable || event.first("EXRULE").is_some() {
        unsupported.push(Unsupported::Rule);
    }
    let keys = |name: &str| -> Vec<String> {
        event
            .properties()
            .filter(|property| property.name == name)
            .flat_map(raw_times)
            .filter_map(|raw| key_in_frame(&raw, &start))
            .collect()
    };
    let recurrence = event.first("RECURRENCE-ID");
    if recurrence.is_some_and(|property| {
        property
            .param("RANGE")
            .is_some_and(|range| range.raw.eq_ignore_ascii_case("THISANDFUTURE"))
    }) {
        unsupported.push(Unsupported::ThisAndFuture);
    }
    let text = |name: &str| {
        event
            .first(name)
            .map(|property| unescape_text(&property.value))
            .unwrap_or_default()
    };
    let status = match event
        .first("STATUS")
        .map(|property| property.value_text().trim().to_ascii_uppercase())
        .as_deref()
    {
        Some("TENTATIVE") => Status::Tentative,
        Some("CANCELLED") => Status::Cancelled,
        _ => Status::Confirmed,
    };
    let transparency = match event.first("TRANSP") {
        Some(property)
            if property
                .value_text()
                .trim()
                .eq_ignore_ascii_case("TRANSPARENT") =>
        {
            Transparency::Free
        }
        _ => Transparency::Busy,
    };
    let organizer = event.first("ORGANIZER").map(mailto);
    let organized_by_other = organizer
        .as_deref()
        .is_some_and(|organizer| !callers.contains(&organizer));
    Some(Projection {
        uid: event.uid(),
        original_start: recurrence
            .and_then(|property| raw_times(property).into_iter().next())
            .and_then(|raw| key_in_frame(&raw, &start)),
        rdates: keys("RDATE"),
        exdates: keys("EXDATE"),
        reminders: event
            .component
            .children
            .iter()
            .filter(|child| child.name == "VALARM")
            .filter_map(|alarm| reminder(alarm, event.document, all_day))
            .collect(),
        title: text("SUMMARY"),
        location: text("LOCATION"),
        description: text("DESCRIPTION"),
        status,
        transparency,
        attendees: event
            .properties()
            .filter(|property| property.name == "ATTENDEE")
            .map(mailto)
            .collect(),
        organizer,
        organized_by_other,
        sequence: event
            .first("SEQUENCE")
            .and_then(|property| property.value_text().trim().parse().ok())
            .unwrap_or(0),
        last_modified: event.first("LAST-MODIFIED").and_then(utc_ms),
        start,
        end,
        rrule,
        unsupported,
    })
}

/// TZIDs this document defines with a VTIMEZONE.
pub(crate) fn defined_zones(document: &Document) -> BTreeMap<String, ()> {
    document
        .components
        .iter()
        .flat_map(|calendar| calendar.children.iter())
        .filter(|component| component.name == "VTIMEZONE")
        .filter_map(|zone| {
            zone.properties
                .iter()
                .filter_map(|id| document.property(*id))
                .find(|property| property.name == "TZID")
                .map(|property| (property.value_text().trim().to_owned(), ()))
        })
        .collect()
}
