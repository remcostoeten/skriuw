use skriuw_recurrence::EventTime;

use crate::{
    document::{Component, Document, Limits, LineId, parse},
    line::Property,
    projection::{Projection, Status, Transparency, Unsupported, defined_zones, project},
    text::{escape_text, fold},
    value::{RawTime, compact, key_from_seconds, key_seconds, raw_times},
    writer::{
        Stamp, alarms, instant_of, status_line, text_line, time_line, transparency_line, vtimezone,
    },
};

/// Which event to change: a master, or one occurrence's override.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct EventTarget {
    pub uid: String,
    pub original_start: Option<String>,
}

/// A new time for an event. `rrule: Some(None)` removes the rule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TimeChange {
    pub start: EventTime,
    pub end: EventTime,
    pub rrule: Option<Option<String>>,
}

/// The fields to change. `None` leaves a field as it is.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EventChange {
    pub title: Option<String>,
    pub location: Option<String>,
    pub description: Option<String>,
    pub time: Option<TimeChange>,
    pub status: Option<Status>,
    pub transparency: Option<Transparency>,
    pub reminders: Option<Vec<i64>>,
}

impl EventChange {
    fn only_reminders(&self) -> bool {
        self.title.is_none()
            && self.location.is_none()
            && self.description.is_none()
            && self.time.is_none()
            && self.status.is_none()
            && self.transparency.is_none()
    }
}

/// Who edits, and whether a change of time kind may drop overrides.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EditOptions {
    pub callers: Vec<String>,
    pub allow_reset: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum EditError {
    #[error("no event {0} in this resource")]
    NotFound(String),
    #[error("someone else organized this event; only reminders can change")]
    NotOrganizer,
    #[error("the time of this event cannot be edited here")]
    TimeNotEditable,
    #[error("changing the kind of time drops the changed occurrences of the series")]
    ResetRequired,
    #[error("the override could not be built: {0}")]
    Override(String),
    #[error("the edited resource does not read back: {0}")]
    Reparse(String),
}

struct Found {
    component: Component,
    projection: Projection,
}

fn property_line(property: &Property, value: &str, drop: &[&str]) -> Vec<u8> {
    let params: String = property
        .params
        .iter()
        .filter(|param| !drop.contains(&param.name.as_str()))
        .map(|param| format!(";{}={}", param.name, param.raw))
        .collect();
    fold(&format!("{}{params}:{value}", property.name))
}

fn same_kind(left: &EventTime, right: &EventTime) -> bool {
    std::mem::discriminant(left) == std::mem::discriminant(right)
}

fn local_key(time: &EventTime) -> String {
    match time {
        EventTime::Date { date } => date.to_string(),
        EventTime::Floating { local }
        | EventTime::Zoned { local, .. }
        | EventTime::Utc { local } => local.to_string(),
    }
}

fn shifted_values(property: &Property, delta: i64) -> String {
    raw_times(property)
        .into_iter()
        .filter_map(|raw| {
            let (key, suffix, date) = match raw {
                RawTime::Date(key) => (key, "", true),
                RawTime::Local(key) => (key, "", false),
                RawTime::Utc(key) => (key, "Z", false),
            };
            let shifted = key_from_seconds(key_seconds(&key)? + delta, date);
            Some(format!("{}{suffix}", compact(&shifted)))
        })
        .collect::<Vec<_>>()
        .join(",")
}

fn recurrence_value(start: &EventTime, key: &str) -> String {
    match start {
        EventTime::Date { .. } => format!(";VALUE=DATE:{}", compact(&key[..10.min(key.len())])),
        EventTime::Floating { .. } => format!(":{}", compact(key)),
        EventTime::Utc { .. } => format!(":{}Z", compact(key)),
        EventTime::Zoned { tz, .. } => format!(";TZID={tz}:{}", compact(key)),
    }
}

impl Document {
    fn commit(
        &mut self,
        apply: impl FnOnce(&mut Document) -> Result<(), EditError>,
    ) -> Result<(), EditError> {
        let mut draft = self.clone();
        apply(&mut draft)?;
        *self = parse(&draft.write(), &Limits::default())
            .map_err(|error| EditError::Reparse(error.to_string()))?;
        Ok(())
    }

    fn find(&self, target: &EventTarget, callers: &[&str]) -> Option<Found> {
        self.events().find_map(|event| {
            let projection = project(&event, callers)?;
            (projection.uid == target.uid && projection.original_start == target.original_start)
                .then(|| Found {
                    component: event.component().clone(),
                    projection,
                })
        })
    }

    fn first_line(&self, component: &Component, name: &str) -> Option<LineId> {
        component.properties.iter().copied().find(|id| {
            self.property(*id)
                .is_some_and(|property| property.name == name)
        })
    }

    fn lines_named(&self, component: &Component, name: &str) -> Vec<LineId> {
        component
            .properties
            .iter()
            .copied()
            .filter(|id| {
                self.property(*id)
                    .is_some_and(|property| property.name == name)
            })
            .collect()
    }

    fn set_line(&mut self, component: &Component, name: &str, line: Vec<u8>) {
        match self.first_line(component, name) {
            Some(id) => self.replace(id, line),
            None => self.insert_before(component.end, line),
        }
    }

    fn set_text(&mut self, component: &Component, name: &str, value: &str) {
        let line = match self
            .first_line(component, name)
            .and_then(|id| self.property(id))
        {
            Some(property) => {
                let drop: &[&str] = if name == "DESCRIPTION" {
                    &["ALTREP"]
                } else {
                    &[]
                };
                property_line(property, &escape_text(value), drop)
            }
            None => text_line(name, value),
        };
        self.set_line(component, name, line);
    }

    fn remove_component(&mut self, component: &Component) {
        for index in component.begin.0..=component.end.0 {
            self.remove(LineId(index));
        }
    }

    fn overrides_of(&self, uid: &str) -> Vec<Component> {
        self.events()
            .filter(|event| event.first("RECURRENCE-ID").is_some() && event.uid() == uid)
            .map(|event| event.component().clone())
            .collect()
    }

    fn stamp_lines(
        &mut self,
        component: &Component,
        stamp: &Stamp,
        raise_sequence: bool,
        sequence: u32,
    ) {
        self.set_line(
            component,
            "DTSTAMP",
            fold(&format!("DTSTAMP:{}", stamp.utc_text())),
        );
        self.set_line(
            component,
            "LAST-MODIFIED",
            fold(&format!("LAST-MODIFIED:{}", stamp.utc_text())),
        );
        if raise_sequence {
            self.set_line(
                component,
                "SEQUENCE",
                fold(&format!("SEQUENCE:{}", sequence + 1)),
            );
        }
    }

    fn ensure_zone(&mut self, before: LineId, time: &EventTime) {
        if let EventTime::Zoned { tz, .. } = time
            && !defined_zones(self).contains_key(&**tz)
        {
            self.insert_before(before, vtimezone(tz, instant_of(time)));
        }
    }

    fn rekey_series(&mut self, master: &Component, uid: &str, delta: i64) {
        for name in ["EXDATE", "RDATE"] {
            for id in self.lines_named(master, name) {
                if let Some(property) = self.property(id).cloned() {
                    let values = shifted_values(&property, delta);
                    self.replace(id, property_line(&property, &values, &[]));
                }
            }
        }
        for child in self.overrides_of(uid) {
            if let Some(id) = self.first_line(&child, "RECURRENCE-ID")
                && let Some(property) = self.property(id).cloned()
            {
                let values = shifted_values(&property, delta);
                self.replace(id, property_line(&property, &values, &[]));
            }
        }
    }

    fn change_time(
        &mut self,
        found: &Found,
        change: &TimeChange,
        allow_reset: bool,
    ) -> Result<(), EditError> {
        let component = &found.component;
        let old = &found.projection;
        let is_master = old.original_start.is_none();
        let has_exceptions = !old.exdates.is_empty()
            || !old.rdates.is_empty()
            || !self.overrides_of(&old.uid).is_empty();
        if is_master && !same_kind(&old.start, &change.start) && has_exceptions {
            if !allow_reset {
                return Err(EditError::ResetRequired);
            }
            for name in ["EXDATE", "RDATE"] {
                for id in self.lines_named(component, name) {
                    self.remove(id);
                }
            }
            for child in self.overrides_of(&old.uid) {
                self.remove_component(&child);
            }
        } else if is_master {
            let delta = key_seconds(&local_key(&change.start)).unwrap_or_default()
                - key_seconds(&local_key(&old.start)).unwrap_or_default();
            if delta != 0 {
                self.rekey_series(component, &old.uid, delta);
            }
        }
        self.ensure_zone(component.begin, &change.start);
        if local_key(&change.end) != local_key(&change.start)
            || !same_kind(&change.end, &change.start)
        {
            self.ensure_zone(component.begin, &change.end);
        }
        self.set_line(component, "DTSTART", time_line("DTSTART", &change.start));
        self.set_line(component, "DTEND", time_line("DTEND", &change.end));
        for id in self.lines_named(component, "DURATION") {
            self.remove(id);
        }
        match &change.rrule {
            Some(Some(rule)) => self.set_line(component, "RRULE", fold(&format!("RRULE:{rule}"))),
            Some(None) => {
                for id in self.lines_named(component, "RRULE") {
                    self.remove(id);
                }
            }
            None => {}
        }
        Ok(())
    }

    fn change_reminders(&mut self, found: &Found, reminders: &[i64]) {
        let component = &found.component;
        let display: Vec<Component> = component
            .children
            .iter()
            .filter(|child| child.name == "VALARM")
            .filter(|alarm| {
                alarm
                    .properties
                    .iter()
                    .filter_map(|id| self.property(*id))
                    .any(|property| {
                        property.name == "ACTION"
                            && property.value_text().trim().eq_ignore_ascii_case("DISPLAY")
                    })
            })
            .cloned()
            .collect();
        for alarm in &display {
            self.remove_component(alarm);
        }
        self.insert_before(component.end, alarms(reminders, &found.projection.title));
    }

    /// Changes one event. Only the properties in the change are rewritten,
    /// plus SEQUENCE when time, rule or status changed, and DTSTAMP and
    /// LAST-MODIFIED. Organizer and attendees are never touched. Nothing
    /// changes when the edit fails.
    pub fn edit(
        &mut self,
        target: &EventTarget,
        change: &EventChange,
        options: &EditOptions,
        stamp: &Stamp,
    ) -> Result<(), EditError> {
        self.commit(|draft| draft.apply_edit(target, change, options, stamp))
    }

    fn apply_edit(
        &mut self,
        target: &EventTarget,
        change: &EventChange,
        options: &EditOptions,
        stamp: &Stamp,
    ) -> Result<(), EditError> {
        let callers: Vec<&str> = options.callers.iter().map(String::as_str).collect();
        let found = self
            .find(target, &callers)
            .ok_or_else(|| EditError::NotFound(target.uid.clone()))?;
        if found.projection.organized_by_other && !change.only_reminders() {
            return Err(EditError::NotOrganizer);
        }
        let locked_time = found.projection.unsupported.iter().any(|reason| {
            matches!(
                reason,
                Unsupported::CustomZone(_) | Unsupported::ThisAndFuture | Unsupported::Rule
            )
        });
        if change.time.is_some() && locked_time {
            return Err(EditError::TimeNotEditable);
        }
        let component = found.component.clone();
        for (name, value) in [
            ("SUMMARY", &change.title),
            ("LOCATION", &change.location),
            ("DESCRIPTION", &change.description),
        ] {
            if let Some(value) = value {
                self.set_text(&component, name, value);
            }
        }
        if let Some(status) = change.status {
            self.set_line(&component, "STATUS", status_line(status));
        }
        if let Some(transparency) = change.transparency {
            self.set_line(&component, "TRANSP", transparency_line(transparency));
        }
        if let Some(time) = &change.time {
            self.change_time(&found, time, options.allow_reset)?;
        }
        let missing_end = found
            .projection
            .unsupported
            .contains(&Unsupported::MissingEnd);
        if change.time.is_none() && missing_end && !found.projection.organized_by_other {
            self.set_line(
                &component,
                "DTEND",
                time_line("DTEND", &found.projection.end),
            );
        }
        if let Some(reminders) = &change.reminders {
            self.change_reminders(&found, reminders);
        }
        let raise = change.time.is_some() || change.status.is_some();
        self.stamp_lines(&component, stamp, raise, found.projection.sequence);
        Ok(())
    }

    /// Writes an override for one occurrence of a series: a copy of the
    /// master without its rule and exceptions, with RECURRENCE-ID in the
    /// master's value type and zone, and the change applied.
    pub fn add_override(
        &mut self,
        uid: &str,
        original: &str,
        change: &EventChange,
        options: &EditOptions,
        stamp: &Stamp,
    ) -> Result<(), EditError> {
        self.commit(|draft| draft.apply_override(uid, original, change, options, stamp))
    }

    fn apply_override(
        &mut self,
        uid: &str,
        original: &str,
        change: &EventChange,
        options: &EditOptions,
        stamp: &Stamp,
    ) -> Result<(), EditError> {
        let callers: Vec<&str> = options.callers.iter().map(String::as_str).collect();
        let master = self
            .find(
                &EventTarget {
                    uid: uid.into(),
                    original_start: None,
                },
                &callers,
            )
            .ok_or_else(|| EditError::NotFound(uid.into()))?;
        let mut text = b"BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\n".to_vec();
        for id in &master.component.properties {
            let skip = self.property(*id).is_some_and(|property| {
                matches!(
                    property.name.as_str(),
                    "RRULE" | "RDATE" | "EXDATE" | "EXRULE" | "DTSTART" | "DTEND" | "DURATION"
                )
            });
            if !skip && let Some(raw) = self.raw(*id) {
                text.extend_from_slice(raw);
                if !raw.ends_with(b"\n") {
                    text.extend_from_slice(b"\r\n");
                }
            }
        }
        let start = master.projection.start.clone();
        let seconds = key_seconds(&local_key(&master.projection.end)).unwrap_or_default()
            - key_seconds(&local_key(&start)).unwrap_or_default();
        let date_only = matches!(start, EventTime::Date { .. });
        let occurrence_end = key_from_seconds(
            key_seconds(original).unwrap_or_default() + seconds,
            date_only,
        );
        text.extend(fold(&format!(
            "RECURRENCE-ID{}",
            recurrence_value(&start, original)
        )));
        text.extend(fold(&format!(
            "DTSTART{}",
            recurrence_value(&start, original)
        )));
        text.extend(fold(&format!(
            "DTEND{}",
            recurrence_value(&master.projection.end, &occurrence_end)
        )));
        text.extend_from_slice(b"END:VEVENT\r\nEND:VCALENDAR\r\n");
        let mut copy = parse(&text, &Limits::default())
            .map_err(|error| EditError::Override(error.to_string()))?;
        let target = EventTarget {
            uid: uid.into(),
            original_start: Some(original.into()),
        };
        copy.apply_edit(&target, change, options, stamp)?;
        let written = copy.write();
        let begin = written
            .windows(12)
            .position(|window| window == b"BEGIN:VEVENT")
            .unwrap_or_default();
        let end = written.len() - b"END:VCALENDAR\r\n".len();
        let calendar_end = self
            .components
            .iter()
            .find(|component| component.name == "VCALENDAR")
            .map(|calendar| calendar.end)
            .ok_or_else(|| EditError::NotFound(uid.into()))?;
        self.insert_before(calendar_end, written[begin..end].to_vec());
        Ok(())
    }

    /// Removes one occurrence from a series with an EXDATE in the master's
    /// value type and zone, and drops its override if there is one.
    pub fn remove_occurrence(
        &mut self,
        uid: &str,
        original: &str,
        options: &EditOptions,
        stamp: &Stamp,
    ) -> Result<(), EditError> {
        self.commit(|draft| draft.apply_removal(uid, original, options, stamp))
    }

    fn apply_removal(
        &mut self,
        uid: &str,
        original: &str,
        options: &EditOptions,
        stamp: &Stamp,
    ) -> Result<(), EditError> {
        let callers: Vec<&str> = options.callers.iter().map(String::as_str).collect();
        let master = self
            .find(
                &EventTarget {
                    uid: uid.into(),
                    original_start: None,
                },
                &callers,
            )
            .ok_or_else(|| EditError::NotFound(uid.into()))?;
        if master.projection.organized_by_other {
            return Err(EditError::NotOrganizer);
        }
        for child in self.overrides_of(uid) {
            let matches = self
                .events()
                .find(|event| event.component().begin == child.begin)
                .and_then(|event| project(&event, &[]))
                .is_some_and(|projection| projection.original_start.as_deref() == Some(original));
            if matches {
                self.remove_component(&child);
            }
        }
        self.insert_before(
            master.component.end,
            fold(&format!(
                "EXDATE{}",
                recurrence_value(&master.projection.start, original)
            )),
        );
        self.stamp_lines(&master.component, stamp, true, master.projection.sequence);
        Ok(())
    }
}
