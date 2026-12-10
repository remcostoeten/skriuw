use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use skriuw_recurrence::{EventTime, OccurrenceKey, RuleText, Until, parse_rule};

use crate::{OperationValidationError, validate_id, validate_timestamp};

pub const MAX_CALENDAR_NAME_BYTES: usize = 256;
pub const MAX_EVENT_TITLE_BYTES: usize = 1_024;
pub const MAX_EVENT_LOCATION_BYTES: usize = 2_048;
pub const MAX_EVENT_DESCRIPTION_BYTES: usize = 65_536;
pub const MAX_EVENT_UID_BYTES: usize = 255;
pub const MAX_EVENT_RULE_BYTES: usize = 1_024;
pub const MAX_EVENT_DATES: usize = 1_000;
pub const MAX_EVENT_REMINDERS: usize = 10;
pub const MAX_REMINDER_MINUTES: i32 = 40_320;
pub const MIN_ALL_DAY_REMINDER_MINUTES: i32 = -1_440;
pub const MAX_ZONE_BYTES: usize = 64;
pub const MAX_IMPORTED_EVENTS: usize = 100;
pub const MAX_SPLIT_MOVED: usize = 500;
pub const CALENDAR_COLORS: [&str; 9] = [
    "gray", "red", "orange", "amber", "green", "teal", "blue", "purple", "pink",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkspaceCalendar {
    pub id: String,
    pub name: String,
    pub color: String,
    pub default_zone: String,
    pub default_reminders: Vec<i32>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarEventTime {
    pub start: EventTime,
    pub end: EventTime,
    pub rrule: Option<String>,
    pub rdates: Vec<String>,
    pub exdates: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Transparency {
    Busy,
    Free,
}

impl Transparency {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Busy => "busy",
            Self::Free => "free",
        }
    }

    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "busy" => Some(Self::Busy),
            "free" => Some(Self::Free),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum EventStatus {
    Confirmed,
    Tentative,
    Cancelled,
}

impl EventStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Confirmed => "confirmed",
            Self::Tentative => "tentative",
            Self::Cancelled => "cancelled",
        }
    }

    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "confirmed" => Some(Self::Confirmed),
            "tentative" => Some(Self::Tentative),
            "cancelled" => Some(Self::Cancelled),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarEventDetails {
    pub title: String,
    pub location: String,
    pub description: String,
    pub reminders: Vec<i32>,
    pub transparency: Transparency,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarEventStatus {
    pub status: EventStatus,
}

/// On a tail: the head it was cut from and the first key that is no longer
/// the head's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SplitFrom {
    pub series_id: String,
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarEventLink {
    pub note_id: Option<String>,
    pub task_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarEvent {
    pub id: String,
    pub calendar_id: String,
    pub uid: String,
    pub series_id: Option<String>,
    pub original_start: Option<String>,
    pub split_from: Option<SplitFrom>,
    pub time: CalendarEventTime,
    pub details: CalendarEventDetails,
    pub status: CalendarEventStatus,
    pub link: CalendarEventLink,
    pub created_at: i64,
    pub updated_at: i64,
}

/// One replicated field group of an event. Each group converges on its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(
    tag = "group",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CalendarEventChange {
    Time { time: CalendarEventTime },
    Details { details: CalendarEventDetails },
    Status { status: CalendarEventStatus },
    Link { link: CalendarEventLink },
    Calendar { calendar_id: String },
}

impl CalendarEventChange {
    #[must_use]
    pub const fn group(&self) -> &'static str {
        match self {
            Self::Time { .. } => "time",
            Self::Details { .. } => "details",
            Self::Status { .. } => "status",
            Self::Link { .. } => "link",
            Self::Calendar { .. } => "calendar",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(
    tag = "field",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum CalendarChange {
    Name { name: String },
    Color { color: String },
    Defaults { zone: String, reminders: Vec<i32> },
}

impl CalendarChange {
    #[must_use]
    pub const fn field(&self) -> &'static str {
        match self {
            Self::Name { .. } => "name",
            Self::Color { .. } => "color",
            Self::Defaults { .. } => "defaults",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCalendar {
    pub calendar: WorkspaceCalendar,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateCalendar {
    pub id: String,
    pub change: CalendarChange,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeleteCalendar {
    pub id: String,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCalendarEvent {
    pub event: Box<CalendarEvent>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImportCalendarEvents {
    pub calendar_id: String,
    pub events: Vec<CalendarEvent>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateCalendarEvent {
    pub id: String,
    pub change: Box<CalendarEventChange>,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeleteCalendarEvent {
    pub id: String,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SplitCalendarSeries {
    pub id: String,
    pub head: Box<CalendarEventTime>,
    pub tail: Box<CalendarEvent>,
    pub moved: Vec<String>,
    pub at: i64,
}

fn invalid(field: &'static str) -> OperationValidationError {
    OperationValidationError::InvalidIdentifier { field }
}

fn bounded(
    field: &'static str,
    value: &str,
    maximum: usize,
) -> Result<(), OperationValidationError> {
    if value.len() > maximum {
        return Err(OperationValidationError::TooLong { field, maximum });
    }
    Ok(())
}

fn validate_name(name: &str) -> Result<(), OperationValidationError> {
    if name.trim().is_empty() {
        return Err(OperationValidationError::Empty {
            field: "calendar name",
        });
    }
    bounded("calendar name", name, MAX_CALENDAR_NAME_BYTES)
}

fn validate_color(color: &str) -> Result<(), OperationValidationError> {
    if CALENDAR_COLORS.contains(&color) {
        Ok(())
    } else {
        Err(invalid("calendar color"))
    }
}

/// A zone name: 1 to 64 bytes of `[A-Za-z0-9_+/-]`. Whether the zone exists
/// is a question for the reader, so a newer tzdb name stays valid.
pub(crate) fn validate_zone(zone: &str) -> Result<(), OperationValidationError> {
    if zone.is_empty() {
        return Err(OperationValidationError::Empty { field: "time zone" });
    }
    bounded("time zone", zone, MAX_ZONE_BYTES)?;
    if zone
        .bytes()
        .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'+' | b'/' | b'-'))
    {
        Ok(())
    } else {
        Err(invalid("time zone"))
    }
}

fn validate_reminders(reminders: &[i32], lowest: i32) -> Result<(), OperationValidationError> {
    if reminders.len() > MAX_EVENT_REMINDERS {
        return Err(OperationValidationError::TooMany {
            field: "reminders",
            maximum: MAX_EVENT_REMINDERS,
        });
    }
    if reminders
        .iter()
        .all(|minutes| (lowest..=MAX_REMINDER_MINUTES).contains(minutes))
    {
        Ok(())
    } else {
        Err(invalid("reminders"))
    }
}

fn validate_uid(uid: &str) -> Result<(), OperationValidationError> {
    if uid.is_empty() {
        return Err(OperationValidationError::Empty { field: "event uid" });
    }
    bounded("event uid", uid, MAX_EVENT_UID_BYTES)?;
    if uid.bytes().all(|byte| (0x21..=0x7e).contains(&byte)) {
        Ok(())
    } else {
        Err(invalid("event uid"))
    }
}

fn key_kind_matches(key: &str, start: &EventTime) -> bool {
    OccurrenceKey::parse(key).is_ok()
        && (key.len() == 10) == matches!(start, EventTime::Date { .. })
}

fn validate_dates(field: &'static str, dates: &[String]) -> Result<(), OperationValidationError> {
    if dates.len() > MAX_EVENT_DATES {
        return Err(OperationValidationError::TooMany {
            field,
            maximum: MAX_EVENT_DATES,
        });
    }
    if dates.iter().all(|date| OccurrenceKey::parse(date).is_ok()) {
        Ok(())
    } else {
        Err(invalid(field))
    }
}

/// The local wall time of a value, comparable as text within one kind.
fn wall(time: &EventTime) -> String {
    match time {
        EventTime::Date { date } => date.to_string(),
        EventTime::Floating { local }
        | EventTime::Utc { local }
        | EventTime::Zoned { local, .. } => local.to_string(),
    }
}

/// Whether a rule text ends at a UTC instant. Local calendars keep UNTIL as
/// local wall time; importers convert it.
#[must_use]
pub fn rule_has_utc_until(rule: &str) -> bool {
    matches!(
        parse_rule(rule),
        Ok(RuleText::Computable(rule)) if matches!(rule.until, Some(Until::Utc(_)))
    )
}

impl CalendarEventTime {
    #[must_use]
    pub fn all_day(&self) -> bool {
        matches!(self.start, EventTime::Date { .. })
    }

    pub fn validate(&self) -> Result<(), OperationValidationError> {
        if std::mem::discriminant(&self.start) != std::mem::discriminant(&self.end) {
            return Err(invalid("event time kinds"));
        }
        for time in [&self.start, &self.end] {
            if let EventTime::Zoned { tz, .. } = time {
                validate_zone(tz)?;
            }
        }
        let same_zone = match (&self.start, &self.end) {
            (EventTime::Zoned { tz: left, .. }, EventTime::Zoned { tz: right, .. }) => {
                left == right
            }
            _ => true,
        };
        if self.all_day() && wall(&self.end) <= wall(&self.start) {
            return Err(invalid("event end"));
        }
        if !self.all_day() && same_zone && wall(&self.end) < wall(&self.start) {
            return Err(invalid("event end"));
        }
        if let Some(rule) = &self.rrule {
            if rule.is_empty() {
                return Err(OperationValidationError::Empty {
                    field: "event rule",
                });
            }
            bounded("event rule", rule, MAX_EVENT_RULE_BYTES)?;
            if rule_has_utc_until(rule) {
                return Err(invalid("event rule until"));
            }
        }
        validate_dates("event rdates", &self.rdates)?;
        validate_dates("event exdates", &self.exdates)
    }
}

impl CalendarEventDetails {
    /// Accepts -1,440 to 40,320 minutes on any event: details and time are
    /// separate groups, so a negative all-day value may meet a timed time.
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        bounded("event title", &self.title, MAX_EVENT_TITLE_BYTES)?;
        bounded("event location", &self.location, MAX_EVENT_LOCATION_BYTES)?;
        bounded(
            "event description",
            &self.description,
            MAX_EVENT_DESCRIPTION_BYTES,
        )?;
        validate_reminders(&self.reminders, MIN_ALL_DAY_REMINDER_MINUTES)
    }

    /// A reminder as it takes effect: a negative value on a timed event reads as 0.
    #[must_use]
    pub fn effective_reminders(&self, all_day: bool) -> Vec<i32> {
        self.reminders
            .iter()
            .map(|minutes| if all_day { *minutes } else { (*minutes).max(0) })
            .collect()
    }
}

impl CalendarEventLink {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        for (field, value) in [
            ("event note id", &self.note_id),
            ("event task id", &self.task_id),
        ] {
            if let Some(value) = value {
                validate_id(field, value)?;
            }
        }
        Ok(())
    }
}

impl WorkspaceCalendar {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("calendar id", &self.id)?;
        validate_name(&self.name)?;
        validate_color(&self.color)?;
        validate_zone(&self.default_zone)?;
        validate_reminders(&self.default_reminders, 0)?;
        validate_timestamp(self.created_at)?;
        validate_timestamp(self.updated_at)
    }
}

impl CalendarEvent {
    /// Validation shared by every place an event appears. The stricter rule
    /// for reminders of a timed event is `validate_new`.
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("event id", &self.id)?;
        validate_id("event calendar id", &self.calendar_id)?;
        validate_uid(&self.uid)?;
        self.time.validate()?;
        self.details.validate()?;
        self.link.validate()?;
        match (&self.series_id, &self.original_start) {
            (Some(series_id), Some(original)) => {
                validate_id("event series id", series_id)?;
                if !key_kind_matches(original, &self.time.start) {
                    return Err(invalid("event original start"));
                }
                if self.time.rrule.is_some()
                    || !self.time.rdates.is_empty()
                    || !self.time.exdates.is_empty()
                {
                    return Err(invalid("override rule"));
                }
            }
            (None, None) => {}
            _ => return Err(invalid("event series")),
        }
        if let Some(split) = &self.split_from {
            validate_id("event split series id", &split.series_id)?;
            if OccurrenceKey::parse(&split.at).is_err() {
                return Err(invalid("event split key"));
            }
        }
        validate_timestamp(self.created_at)?;
        validate_timestamp(self.updated_at)
    }

    /// The rules of a create or an import: a timed event takes no reminder
    /// after its start.
    pub fn validate_new(&self) -> Result<(), OperationValidationError> {
        self.validate()?;
        if !self.time.all_day() {
            validate_reminders(&self.details.reminders, 0)?;
        }
        Ok(())
    }
}

impl CreateCalendar {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        self.calendar.validate()
    }
}

impl UpdateCalendar {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("calendar id", &self.id)?;
        validate_timestamp(self.at)?;
        match &self.change {
            CalendarChange::Name { name } => validate_name(name),
            CalendarChange::Color { color } => validate_color(color),
            CalendarChange::Defaults { zone, reminders } => {
                validate_zone(zone)?;
                validate_reminders(reminders, 0)
            }
        }
    }
}

impl DeleteCalendar {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("calendar id", &self.id)?;
        validate_timestamp(self.at)
    }
}

impl CreateCalendarEvent {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        if self.event.split_from.is_some() {
            return Err(invalid("event split from"));
        }
        self.event.validate_new()
    }
}

impl ImportCalendarEvents {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("calendar id", &self.calendar_id)?;
        if self.events.is_empty() {
            return Err(OperationValidationError::Empty {
                field: "imported events",
            });
        }
        if self.events.len() > MAX_IMPORTED_EVENTS {
            return Err(OperationValidationError::TooMany {
                field: "imported events",
                maximum: MAX_IMPORTED_EVENTS,
            });
        }
        let mut seen = BTreeSet::new();
        for event in &self.events {
            event.validate_new()?;
            if event.calendar_id != self.calendar_id {
                return Err(invalid("imported event calendar"));
            }
            if !seen.insert(event.id.as_str()) {
                return Err(OperationValidationError::Duplicate {
                    field: "imported events",
                    id: event.id.clone(),
                });
            }
        }
        Ok(())
    }
}

impl UpdateCalendarEvent {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("event id", &self.id)?;
        validate_timestamp(self.at)?;
        match self.change.as_ref() {
            CalendarEventChange::Time { time } => time.validate(),
            CalendarEventChange::Details { details } => details.validate(),
            CalendarEventChange::Status { .. } => Ok(()),
            CalendarEventChange::Link { link } => link.validate(),
            CalendarEventChange::Calendar { calendar_id } => {
                validate_id("event calendar id", calendar_id)
            }
        }
    }
}

impl DeleteCalendarEvent {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("event id", &self.id)?;
        validate_timestamp(self.at)
    }
}

impl SplitCalendarSeries {
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        validate_id("event id", &self.id)?;
        validate_timestamp(self.at)?;
        self.head.validate()?;
        self.tail.validate_new()?;
        let Some(split) = &self.tail.split_from else {
            return Err(invalid("split tail"));
        };
        if split.series_id != self.id || self.tail.id == self.id {
            return Err(invalid("split tail"));
        }
        if self.moved.len() > MAX_SPLIT_MOVED {
            return Err(OperationValidationError::TooMany {
                field: "split moved overrides",
                maximum: MAX_SPLIT_MOVED,
            });
        }
        for id in &self.moved {
            validate_id("split moved override", id)?;
        }
        Ok(())
    }
}

/// What an archive holds of calendars: local calendars, their events and the
/// tombstones of both. Unreachable rows travel too, so a late move or split
/// lands on a hydrated device as it does on the others.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarArchive {
    #[serde(default)]
    pub calendars: Vec<WorkspaceCalendar>,
    #[serde(default)]
    pub events: Vec<CalendarEvent>,
    #[serde(default)]
    pub tombstones: Vec<CalendarTombstone>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CalendarTombstone {
    pub kind: String,
    pub id: String,
    pub created_at: i64,
}

pub const CALENDAR_TOMBSTONE_KINDS: [&str; 3] =
    ["calendar", "calendar_event", "calendar_connection"];

impl CalendarArchive {
    /// Refuses duplicate ids and invalid groups. Accepts an unknown note or
    /// task, an override without its master and an event without a calendar.
    pub fn validate(&self) -> Result<(), OperationValidationError> {
        let mut calendars = BTreeSet::new();
        for calendar in &self.calendars {
            calendar.validate()?;
            if !calendars.insert(calendar.id.as_str()) {
                return Err(OperationValidationError::Duplicate {
                    field: "archive calendars",
                    id: calendar.id.clone(),
                });
            }
        }
        let mut events = BTreeSet::new();
        for event in &self.events {
            event.validate()?;
            if !events.insert(event.id.as_str()) {
                return Err(OperationValidationError::Duplicate {
                    field: "archive calendar events",
                    id: event.id.clone(),
                });
            }
        }
        for tombstone in &self.tombstones {
            validate_id("calendar tombstone id", &tombstone.id)?;
            validate_timestamp(tombstone.created_at)?;
            if !CALENDAR_TOMBSTONE_KINDS.contains(&tombstone.kind.as_str()) {
                return Err(invalid("calendar tombstone kind"));
            }
        }
        Ok(())
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.calendars.is_empty() && self.events.is_empty() && self.tombstones.is_empty()
    }
}

/// A calendar as the snapshot shows it. Local calendars only until connected
/// ones arrive with their own kind and access.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarRecord {
    pub id: String,
    pub name: String,
    pub color: String,
    pub kind: String,
    pub access: String,
    pub connection_id: Option<String>,
    pub remote_calendar_id: Option<String>,
    pub default_zone: String,
    pub default_reminders: Vec<i32>,
    pub created_at: i64,
    pub updated_at: i64,
}

impl From<WorkspaceCalendar> for CalendarRecord {
    fn from(calendar: WorkspaceCalendar) -> Self {
        Self {
            id: calendar.id,
            name: calendar.name,
            color: calendar.color,
            kind: "local".into(),
            access: "owner".into(),
            connection_id: None,
            remote_calendar_id: None,
            default_zone: calendar.default_zone,
            default_reminders: calendar.default_reminders,
            created_at: calendar.created_at,
            updated_at: calendar.updated_at,
        }
    }
}

/// A day or event mention in a note, as `calendar_references` stores it.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarMention {
    pub kind: String,
    pub target_id: String,
    pub occurrence: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarReference {
    pub source_note_id: String,
    pub kind: String,
    pub target_id: String,
    pub occurrence: String,
}

fn collect_mentions(value: &serde_json::Value, found: &mut BTreeSet<CalendarMention>) {
    match value {
        serde_json::Value::Array(items) => {
            for item in items {
                collect_mentions(item, found);
            }
        }
        serde_json::Value::Object(object) => {
            if object.get("type").and_then(serde_json::Value::as_str) == Some("mention_ref")
                && let Some(attrs) = object.get("attrs")
                && let (Some(kind), Some(id)) = (
                    attrs.get("kind").and_then(serde_json::Value::as_str),
                    attrs.get("id").and_then(serde_json::Value::as_str),
                )
            {
                let mention = match kind {
                    "day" => Some((id, "")),
                    "event" => Some(id.split_once('@').unwrap_or((id, ""))),
                    _ => None,
                };
                if let Some((target, occurrence)) = mention
                    && !target.is_empty()
                {
                    found.insert(CalendarMention {
                        kind: kind.into(),
                        target_id: target.into(),
                        occurrence: occurrence.into(),
                    });
                }
            }
            for child in object.values() {
                collect_mentions(child, found);
            }
        }
        _ => {}
    }
}

/// The day and event mentions of a document, deduplicated and sorted. Never
/// checks that a target exists: a mention of a deleted or not yet synced event
/// is still a mention.
#[must_use]
pub fn calendar_mentions(document: &serde_json::Value) -> Vec<CalendarMention> {
    let mut found = BTreeSet::new();
    collect_mentions(document, &mut found);
    found.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn timed(start: &str, end: &str) -> CalendarEventTime {
        serde_json::from_value(json!({
            "start": { "kind": "zoned", "local": start, "tz": "Europe/Amsterdam" },
            "end": { "kind": "zoned", "local": end, "tz": "Europe/Amsterdam" },
            "rrule": null, "rdates": [], "exdates": []
        }))
        .expect("time")
    }

    fn all_day(start: &str, end: &str) -> CalendarEventTime {
        serde_json::from_value(json!({
            "start": { "kind": "date", "date": start },
            "end": { "kind": "date", "date": end },
            "rrule": null, "rdates": [], "exdates": []
        }))
        .expect("time")
    }

    fn event(time: CalendarEventTime, reminders: Vec<i32>) -> CalendarEvent {
        CalendarEvent {
            id: "event-1".into(),
            calendar_id: "calendar-1".into(),
            uid: "event-1@skriuw.com".into(),
            series_id: None,
            original_start: None,
            split_from: None,
            time,
            details: CalendarEventDetails {
                title: "Dentist".into(),
                location: String::new(),
                description: String::new(),
                reminders,
                transparency: Transparency::Busy,
            },
            status: CalendarEventStatus {
                status: EventStatus::Confirmed,
            },
            link: CalendarEventLink {
                note_id: None,
                task_id: None,
            },
            created_at: 1,
            updated_at: 1,
        }
    }

    #[test]
    fn accepts_an_event_before_1970() {
        let old = event(timed("1912-04-14T23:40:00", "1912-04-15T02:20:00"), vec![]);
        assert_eq!(old.validate_new(), Ok(()));
    }

    #[test]
    fn rejects_mixed_kinds() {
        let mut time = timed("2026-12-01T09:00:00", "2026-12-01T10:00:00");
        time.end = all_day("2026-12-01", "2026-12-02").end;
        assert!(time.validate().is_err());
    }

    #[test]
    fn rejects_an_all_day_end_on_the_start() {
        assert!(all_day("2026-12-01", "2026-12-01").validate().is_err());
        assert_eq!(all_day("2026-12-01", "2026-12-02").validate(), Ok(()));
        assert!(
            timed("2026-12-01T10:00:00", "2026-12-01T09:00:00")
                .validate()
                .is_err()
        );
        assert_eq!(
            timed("2026-12-01T10:00:00", "2026-12-01T10:00:00").validate(),
            Ok(())
        );
    }

    #[test]
    fn keeps_an_unsupported_rule() {
        let mut time = all_day("2026-12-01", "2026-12-02");
        time.rrule = Some("FREQ=YEARLY;RSCALE=CHINESE".into());
        assert_eq!(time.validate(), Ok(()));
    }

    #[test]
    fn refuses_a_utc_until_in_a_local_calendar() {
        let mut time = timed("2026-12-01T09:00:00", "2026-12-01T10:00:00");
        time.rrule = Some("FREQ=DAILY;UNTIL=20261210T080000Z".into());
        assert!(time.validate().is_err());
        time.rrule = Some("FREQ=DAILY;UNTIL=20261210T090000".into());
        assert_eq!(time.validate(), Ok(()));
    }

    #[test]
    fn all_day_reminders_accept_the_day_itself() {
        assert_eq!(
            event(all_day("2026-12-01", "2026-12-02"), vec![-540]).validate_new(),
            Ok(())
        );
        let timed_event = event(
            timed("2026-12-01T09:00:00", "2026-12-01T10:00:00"),
            vec![-540],
        );
        assert!(timed_event.validate_new().is_err());
        let archive = CalendarArchive {
            calendars: vec![],
            events: vec![timed_event.clone()],
            tombstones: vec![],
        };
        assert_eq!(archive.validate(), Ok(()));
        assert_eq!(timed_event.details.effective_reminders(false), vec![0]);
        assert_eq!(timed_event.details.effective_reminders(true), vec![-540]);
    }

    #[test]
    fn bounds_table() {
        let mut long = event(all_day("2026-12-01", "2026-12-02"), vec![]);
        long.details.title = "x".repeat(MAX_EVENT_TITLE_BYTES + 1);
        assert!(long.validate().is_err());
        let mut reminders = event(all_day("2026-12-01", "2026-12-02"), vec![0; 11]);
        assert!(reminders.validate().is_err());
        reminders.details.reminders = vec![MAX_REMINDER_MINUTES + 1];
        assert!(reminders.validate().is_err());
        let mut uid = event(all_day("2026-12-01", "2026-12-02"), vec![]);
        uid.uid = "has space".into();
        assert!(uid.validate().is_err());
        let calendar = WorkspaceCalendar {
            id: "calendar-1".into(),
            name: "Home".into(),
            color: "teal".into(),
            default_zone: "America/Argentina/Buenos_Aires".into(),
            default_reminders: vec![10],
            created_at: 1,
            updated_at: 1,
        };
        assert_eq!(calendar.validate(), Ok(()));
        for broken in [
            WorkspaceCalendar {
                color: "mauve".into(),
                ..calendar.clone()
            },
            WorkspaceCalendar {
                default_zone: "Bad Zone".into(),
                ..calendar.clone()
            },
            WorkspaceCalendar {
                name: " ".into(),
                ..calendar.clone()
            },
            WorkspaceCalendar {
                default_reminders: vec![-1],
                ..calendar.clone()
            },
        ] {
            assert!(broken.validate().is_err(), "{broken:?}");
        }
        let year_zero = serde_json::from_value::<CalendarEventTime>(json!({
            "start": { "kind": "date", "date": "1500-01-01" },
            "end": { "kind": "date", "date": "1500-01-02" },
            "rrule": null, "rdates": [], "exdates": []
        }));
        assert!(year_zero.is_err());
    }

    #[test]
    fn an_override_names_its_master_and_carries_no_rule() {
        let mut child = event(timed("2026-12-08T14:00:00", "2026-12-08T15:00:00"), vec![]);
        child.series_id = Some("master".into());
        child.original_start = Some("2026-12-08T09:00:00".into());
        assert_eq!(child.validate(), Ok(()));
        child.original_start = Some("2026-12-08".into());
        assert!(child.validate().is_err());
        child.original_start = Some("2026-12-08T09:00:00".into());
        child.time.rrule = Some("FREQ=DAILY".into());
        assert!(child.validate().is_err());
        child.time.rrule = None;
        child.series_id = None;
        assert!(child.validate().is_err());
    }

    #[test]
    fn a_create_refuses_a_split_tail_and_a_split_requires_one() {
        let mut tail = event(all_day("2026-12-10", "2026-12-11"), vec![]);
        tail.id = "tail".into();
        tail.split_from = Some(SplitFrom {
            series_id: "event-1".into(),
            at: "2026-12-10".into(),
        });
        assert!(
            CreateCalendarEvent {
                event: Box::new(tail.clone())
            }
            .validate()
            .is_err()
        );
        let split = SplitCalendarSeries {
            id: "event-1".into(),
            head: Box::new(all_day("2026-12-01", "2026-12-02")),
            tail: Box::new(tail.clone()),
            moved: vec!["child".into()],
            at: 2,
        };
        assert_eq!(split.validate(), Ok(()));
        let mut stray = split.clone();
        stray.tail.split_from = None;
        assert!(stray.validate().is_err());
        let mut other = split;
        other.id = "someone-else".into();
        assert!(other.validate().is_err());
    }

    #[test]
    fn an_unknown_field_on_a_calendar_type_is_refused() {
        let mut value =
            serde_json::to_value(event(all_day("2026-12-01", "2026-12-02"), vec![])).expect("json");
        value["details"]["colorId"] = json!("5");
        assert!(serde_json::from_value::<CalendarEvent>(value).is_err());
        let change = json!({ "group": "details", "details": {
            "title": "", "location": "", "description": "", "reminders": [], "transparency": "free"
        }, "extra": 1 });
        assert!(serde_json::from_value::<CalendarEventChange>(change).is_err());
        let calendar = json!({ "field": "name", "name": "Home", "extra": true });
        assert!(serde_json::from_value::<CalendarChange>(calendar).is_err());
    }

    #[test]
    fn an_import_holds_one_to_a_hundred_events_of_its_calendar() {
        let one = event(all_day("2026-12-01", "2026-12-02"), vec![]);
        let import = ImportCalendarEvents {
            calendar_id: "calendar-1".into(),
            events: vec![one.clone()],
        };
        assert_eq!(import.validate(), Ok(()));
        let twice = ImportCalendarEvents {
            events: vec![one.clone(), one.clone()],
            ..import.clone()
        };
        assert!(twice.validate().is_err());
        let empty = ImportCalendarEvents {
            events: vec![],
            ..import.clone()
        };
        assert!(empty.validate().is_err());
        let elsewhere = ImportCalendarEvents {
            calendar_id: "calendar-2".into(),
            ..import
        };
        assert!(elsewhere.validate().is_err());
    }

    #[test]
    fn mentions_are_read_from_mention_refs() {
        let document = json!({
            "type": "doc",
            "content": [
                { "type": "paragraph", "content": [
                    { "type": "mention_ref", "attrs": { "kind": "day", "id": "2026-11-30" } },
                    { "type": "mention_ref", "attrs": { "kind": "event", "id": "standup@2026-11-30" } },
                    { "type": "mention_ref", "attrs": { "kind": "event", "id": "dentist" } },
                    { "type": "mention_ref", "attrs": { "kind": "note", "id": "other" } },
                    { "type": "mention_ref", "attrs": { "kind": "day", "id": "2026-11-30" } }
                ]}
            ]
        });
        let found = calendar_mentions(&document);
        let shape: Vec<_> = found
            .iter()
            .map(|mention| {
                (
                    mention.kind.as_str(),
                    mention.target_id.as_str(),
                    mention.occurrence.as_str(),
                )
            })
            .collect();
        assert_eq!(
            shape,
            [
                ("day", "2026-11-30", ""),
                ("event", "dentist", ""),
                ("event", "standup", "2026-11-30"),
            ]
        );
    }

    #[test]
    fn the_shared_calendar_operations_decode_and_validate() {
        let push: serde_json::Value = serde_json::from_str(include_str!(
            "../../../__tests__/fixtures/contracts/calendar-operations.json"
        ))
        .expect("fixture");
        let operations = push["operations"].as_array().expect("operations");
        assert_eq!(operations.len(), 8);
        for entry in operations {
            let envelope: crate::WorkspaceOperationEnvelope =
                serde_json::from_value(entry["operation"].clone()).expect("decodes");
            assert_eq!(envelope.validate(), Ok(()), "{}", entry["operationId"]);
        }
    }

    #[test]
    fn an_unknown_field_on_a_calendar_operation_is_unreadable() {
        let push: serde_json::Value = serde_json::from_str(include_str!(
            "../../../__tests__/fixtures/contracts/calendar-operations.json"
        ))
        .expect("fixture");
        for entry in push["operations"].as_array().expect("operations") {
            let mut operation = entry["operation"].clone();
            operation["operation"]["colorId"] = json!("5");
            assert!(
                serde_json::from_value::<crate::WorkspaceOperationEnvelope>(operation).is_err(),
                "{}",
                entry["operationId"]
            );
        }
    }
}

/// One date of an event as a view shows it. `key` is the event id for a
/// single event and `seriesId@originalStart` for a date of a series.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct EventOccurrence {
    pub key: String,
    pub event_id: String,
    pub series_id: Option<String>,
    pub calendar_id: String,
    pub original_start: Option<String>,
    pub start: EventTime,
    pub end: EventTime,
    pub start_utc: i64,
    pub end_utc: i64,
    pub title: String,
    pub location: String,
    pub description: String,
    pub status: EventStatus,
    pub recurring: bool,
    pub editable: bool,
    pub note_id: Option<String>,
    pub task_id: Option<String>,
    /// Minutes before the start to remind, from the row shown.
    pub reminders: Vec<i32>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarProblem {
    pub event_id: String,
    pub reason: String,
}

/// The occurrences that touch the days `from` to `to` (exclusive) in a
/// viewer's zone, with the calendars they belong to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarRange {
    pub from: String,
    pub to: String,
    pub zone: String,
    pub calendars: Vec<CalendarRecord>,
    pub occurrences: Vec<EventOccurrence>,
    pub problems: Vec<CalendarProblem>,
}

/// An event row with the overrides of its series, for the editor.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalendarEventDetail {
    pub event: CalendarEvent,
    pub overrides: Vec<CalendarEvent>,
    pub editable: bool,
}
