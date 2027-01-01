use rusqlite::{OptionalExtension, Transaction, params};
use skriuw_domain::{
    CalendarArchive, CalendarChange, CalendarEvent, CalendarEventChange, CalendarEventDetails,
    CalendarEventLink, CalendarEventStatus, CalendarEventTime, CalendarRecord, CalendarReference,
    CalendarTombstone, EventStatus, SplitFrom, Transparency, WorkspaceCalendar, WorkspaceOperation,
    calendar_mentions,
};
use skriuw_recurrence::{DateKey, EventTime, LocalDateTime, Series, series_bounds, tzdb_version};

use crate::{
    StorageError,
    error::{backend, json_backend},
};

const ENDLESS: &str = "9999-12-31";
const DAY_MS: i64 = 86_400_000;
/// `ENDLESS` in days since 1970. A later day would sort before it as text.
const ENDLESS_DAY: i64 = 2_932_896;

/// Where a calendar write comes from. A local write of a row that was never
/// sent keeps it on this device; a remote write always clears the mark.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CalendarOrigin {
    Local { held: bool },
    Remote,
}

impl CalendarOrigin {
    const fn held(self) -> bool {
        matches!(self, Self::Local { held: true })
    }
}

fn date_of_ms(ms: i64) -> String {
    let days = ms.div_euclid(DAY_MS).min(ENDLESS_DAY);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}")
}

fn wall_text(time: &EventTime) -> String {
    match time {
        EventTime::Date { date } => date.to_string(),
        EventTime::Floating { local }
        | EventTime::Utc { local }
        | EventTime::Zoned { local, .. } => local.to_string(),
    }
}

const fn kind_of(time: &EventTime) -> &'static str {
    match time {
        EventTime::Date { .. } => "date",
        EventTime::Floating { .. } => "floating",
        EventTime::Zoned { .. } => "zoned",
        EventTime::Utc { .. } => "utc",
    }
}

fn zone_of(time: &EventTime) -> Option<&str> {
    match time {
        EventTime::Zoned { tz, .. } => Some(tz),
        _ => None,
    }
}

fn time_from(kind: &str, local: &str, tz: Option<String>) -> Result<EventTime, StorageError> {
    let invalid = |_| StorageError::Backend(format!("stored event time {local} is malformed"));
    Ok(match kind {
        "date" => EventTime::Date {
            date: DateKey::parse(local).map_err(invalid)?,
        },
        "floating" => EventTime::Floating {
            local: LocalDateTime::parse(local).map_err(invalid)?,
        },
        "utc" => EventTime::Utc {
            local: LocalDateTime::parse(local).map_err(invalid)?,
        },
        _ => EventTime::Zoned {
            local: LocalDateTime::parse(local).map_err(invalid)?,
            tz: tz.unwrap_or_default().into(),
        },
    })
}

/// The day before a key, for an exclusive all-day end or a timed end at midnight.
fn previous_day(date: &str) -> String {
    let parse = |range: std::ops::Range<usize>| date[range].parse::<i64>().unwrap_or_default();
    let (year, month, day) = (parse(0..4), parse(5..7), parse(8..10));
    let shifted_year = year - i64::from(month <= 2);
    let era = shifted_year.div_euclid(400);
    let yoe = shifted_year.rem_euclid(400);
    let shifted = month + if month > 2 { -3 } else { 9 };
    let doy = (153 * shifted + 2) / 5 + day - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    date_of_ms((days - 1) * DAY_MS)
}

/// The first and last local day a single event covers in its own zone.
fn single_days(time: &CalendarEventTime) -> (String, String) {
    let start = wall_text(&time.start);
    let end = wall_text(&time.end);
    let first = start[..10].to_owned();
    let last = if time.all_day() {
        previous_day(&end)
    } else if end.ends_with("T00:00:00") && end > start {
        previous_day(&end[..10])
    } else {
        end[..10].to_owned()
    };
    (first.clone(), last.max(first))
}

const fn recurring(time: &CalendarEventTime) -> bool {
    time.rrule.is_some() || !time.rdates.is_empty()
}

/// The days a recurring master can touch, or `None` when the rule cannot be
/// computed: then the series counts as endless.
fn bounds_of(time: &CalendarEventTime) -> Option<(String, String)> {
    let series = Series {
        start: &time.start,
        end: &time.end,
        rrule: time.rrule.as_deref(),
        rdates: &time.rdates,
        exdates: &time.exdates,
    };
    let bounds = series_bounds(&series).ok()?;
    Some((
        date_of_ms(bounds.first_utc),
        bounds
            .last_utc
            .map_or_else(|| ENDLESS.to_owned(), date_of_ms),
    ))
}

/// The tables a set of calendars lives in: the synced local ones or the
/// device-local mirror of a connected account.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Tables {
    pub calendars: &'static str,
    pub events: &'static str,
    pub details: &'static str,
    pub bounds: &'static str,
}

pub(crate) const LOCAL: Tables = Tables {
    calendars: "calendars",
    events: "calendar_events",
    details: "calendar_event_details",
    bounds: "calendar_series_bounds",
};

pub(crate) const MIRROR: Tables = Tables {
    calendars: "mirror_calendars",
    events: "mirror_calendar_events",
    details: "mirror_calendar_event_details",
    bounds: "mirror_calendar_series_bounds",
};

fn write_bounds(
    transaction: &Transaction<'_>,
    tables: Tables,
    event_id: &str,
    time: &CalendarEventTime,
) -> Result<(String, String), StorageError> {
    transaction
        .execute(
            &format!("DELETE FROM {} WHERE event_id = ?1", tables.bounds),
            [event_id],
        )
        .map_err(backend)?;
    if !recurring(time) {
        return Ok(single_days(time));
    }
    let start = wall_text(&time.start)[..10].to_owned();
    let (first, last, computable) = match bounds_of(time) {
        Some((first, last)) => (first.min(start), last, true),
        None => (start, ENDLESS.to_owned(), false),
    };
    transaction
        .execute(
            &format!(
                "INSERT INTO {} \
                 (event_id, first_day, last_day, computable, tzdb_version) \
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                tables.bounds
            ),
            params![event_id, first, last, computable, tzdb_version()],
        )
        .map_err(backend)?;
    Ok((first, last))
}

fn json_text<T: serde::Serialize>(value: &T) -> Result<String, StorageError> {
    serde_json::to_string(value).map_err(json_backend)
}

pub(crate) fn upsert_calendar(
    transaction: &Transaction<'_>,
    calendar: &WorkspaceCalendar,
    held: bool,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "INSERT INTO calendars \
             (id, name, color, default_zone, default_reminders_json, held, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) \
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color, \
             default_zone = excluded.default_zone, \
             default_reminders_json = excluded.default_reminders_json, held = excluded.held, \
             created_at = excluded.created_at, updated_at = excluded.updated_at",
            params![
                calendar.id,
                calendar.name,
                calendar.color,
                calendar.default_zone,
                json_text(&calendar.default_reminders)?,
                held,
                calendar.created_at,
                calendar.updated_at
            ],
        )
        .map_err(backend)?;
    Ok(())
}

/// Writes an event row whole: the row, its description and its series bounds.
pub(crate) fn upsert_event(
    transaction: &Transaction<'_>,
    event: &CalendarEvent,
    held: bool,
) -> Result<(), StorageError> {
    upsert_event_into(transaction, LOCAL, event, held)
}

pub(crate) fn upsert_event_into(
    transaction: &Transaction<'_>,
    tables: Tables,
    event: &CalendarEvent,
    held: bool,
) -> Result<(), StorageError> {
    let (first_day, last_day) = write_bounds_days(&event.time);
    transaction
        .execute(
            &format!("INSERT INTO {} (id, calendar_id, uid, series_id, original_start, \
             split_from, split_at, start_kind, start_local, start_tz, end_local, end_tz, \
             first_day, last_day, rrule, rdates_json, exdates_json, title, location, \
             transparency, reminders_json, status, note_id, task_id, held, created_at, updated_at) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, \
             ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27) \
             ON CONFLICT(id) DO UPDATE SET calendar_id = excluded.calendar_id, uid = excluded.uid, \
             series_id = excluded.series_id, original_start = excluded.original_start, \
             split_from = excluded.split_from, split_at = excluded.split_at, \
             start_kind = excluded.start_kind, start_local = excluded.start_local, \
             start_tz = excluded.start_tz, end_local = excluded.end_local, \
             end_tz = excluded.end_tz, first_day = excluded.first_day, \
             last_day = excluded.last_day, rrule = excluded.rrule, \
             rdates_json = excluded.rdates_json, exdates_json = excluded.exdates_json, \
             title = excluded.title, location = excluded.location, \
             transparency = excluded.transparency, reminders_json = excluded.reminders_json, \
             status = excluded.status, note_id = excluded.note_id, task_id = excluded.task_id, \
             held = excluded.held, created_at = excluded.created_at, updated_at = excluded.updated_at",
            tables.events),
            params![
                event.id,
                event.calendar_id,
                event.uid,
                event.series_id,
                event.original_start,
                event.split_from.as_ref().map(|split| &split.series_id),
                event.split_from.as_ref().map(|split| &split.at),
                kind_of(&event.time.start),
                wall_text(&event.time.start),
                zone_of(&event.time.start),
                wall_text(&event.time.end),
                zone_of(&event.time.end),
                first_day,
                last_day,
                event.time.rrule,
                json_text(&event.time.rdates)?,
                json_text(&event.time.exdates)?,
                event.details.title,
                event.details.location,
                event.details.transparency.as_str(),
                json_text(&event.details.reminders)?,
                event.status.status.as_str(),
                event.link.note_id,
                event.link.task_id,
                held,
                event.created_at,
                event.updated_at
            ],
        )
        .map_err(backend)?;
    transaction
        .execute(
            &format!(
                "INSERT INTO {} (event_id, description) VALUES (?1, ?2) \
                 ON CONFLICT(event_id) DO UPDATE SET description = excluded.description",
                tables.details
            ),
            params![event.id, event.details.description],
        )
        .map_err(backend)?;
    let (first, last) = write_bounds(transaction, tables, &event.id, &event.time)?;
    transaction
        .execute(
            &format!(
                "UPDATE {} SET first_day = ?2, last_day = ?3 WHERE id = ?1",
                tables.events
            ),
            params![event.id, first, last],
        )
        .map_err(backend)?;
    Ok(())
}

fn write_bounds_days(time: &CalendarEventTime) -> (String, String) {
    if recurring(time) {
        let start = wall_text(&time.start)[..10].to_owned();
        (start, ENDLESS.to_owned())
    } else {
        single_days(time)
    }
}

pub(crate) type EventRow = (
    (
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<String>,
        Option<String>,
    ),
    (String, String, Option<String>, String, Option<String>),
    (
        Option<String>,
        String,
        String,
        String,
        String,
        String,
        String,
        String,
    ),
    (Option<String>, Option<String>, i64, i64, String),
);

pub(crate) const EVENT_COLUMNS: &str = "e.id, e.calendar_id, e.uid, e.series_id, e.original_start, \
    e.split_from, e.split_at, e.start_kind, e.start_local, e.start_tz, e.end_local, e.end_tz, \
    e.rrule, e.rdates_json, e.exdates_json, e.title, e.location, e.transparency, \
    e.reminders_json, e.status, e.note_id, e.task_id, e.created_at, e.updated_at, \
    COALESCE(d.description, '')";

pub(crate) fn event_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<EventRow> {
    Ok((
        (
            row.get(0)?,
            row.get(1)?,
            row.get(2)?,
            row.get(3)?,
            row.get(4)?,
            row.get(5)?,
            row.get(6)?,
        ),
        (
            row.get(7)?,
            row.get(8)?,
            row.get(9)?,
            row.get(10)?,
            row.get(11)?,
        ),
        (
            row.get(12)?,
            row.get(13)?,
            row.get(14)?,
            row.get(15)?,
            row.get(16)?,
            row.get(17)?,
            row.get(18)?,
            row.get(19)?,
        ),
        (
            row.get(20)?,
            row.get(21)?,
            row.get(22)?,
            row.get(23)?,
            row.get(24)?,
        ),
    ))
}

pub(crate) fn event_from(row: EventRow) -> Result<CalendarEvent, StorageError> {
    let (
        (id, calendar_id, uid, series_id, original_start, split_from, split_at),
        times,
        fields,
        tail,
    ) = row;
    let (start_kind, start_local, start_tz, end_local, end_tz) = times;
    let (rrule, rdates, exdates, title, location, transparency, reminders, status) = fields;
    let (note_id, task_id, created_at, updated_at, description) = tail;
    let parse_list = |text: &str| serde_json::from_str::<Vec<String>>(text).map_err(json_backend);
    Ok(CalendarEvent {
        id,
        calendar_id,
        uid,
        series_id,
        original_start,
        split_from: split_from
            .zip(split_at)
            .map(|(series_id, at)| SplitFrom { series_id, at }),
        time: CalendarEventTime {
            start: time_from(&start_kind, &start_local, start_tz)?,
            end: time_from(&start_kind, &end_local, end_tz)?,
            rrule,
            rdates: parse_list(&rdates)?,
            exdates: parse_list(&exdates)?,
        },
        details: CalendarEventDetails {
            title,
            location,
            description,
            reminders: serde_json::from_str(&reminders).map_err(json_backend)?,
            transparency: Transparency::parse(&transparency).unwrap_or(Transparency::Busy),
        },
        status: CalendarEventStatus {
            status: EventStatus::parse(&status).unwrap_or(EventStatus::Confirmed),
        },
        link: CalendarEventLink { note_id, task_id },
        created_at,
        updated_at,
    })
}

pub(crate) fn read_event(
    transaction: &rusqlite::Connection,
    id: &str,
) -> Result<Option<CalendarEvent>, StorageError> {
    let row = transaction
        .query_row(
            &format!(
                "SELECT {EVENT_COLUMNS} FROM calendar_events e \
                 LEFT JOIN calendar_event_details d ON d.event_id = e.id WHERE e.id = ?1"
            ),
            [id],
            event_row,
        )
        .optional()
        .map_err(backend)?;
    row.map(event_from).transpose()
}

/// Every event row, reachable or not, optionally without the held ones.
pub(crate) fn read_events(
    connection: &rusqlite::Connection,
    with_held: bool,
) -> Result<Vec<CalendarEvent>, StorageError> {
    let mut statement = connection
        .prepare(&format!(
            "SELECT {EVENT_COLUMNS} FROM calendar_events e \
             LEFT JOIN calendar_event_details d ON d.event_id = e.id \
             WHERE ?1 OR e.held = 0 ORDER BY e.id"
        ))
        .map_err(backend)?;
    let rows = statement
        .query_map([with_held], event_row)
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    rows.into_iter().map(event_from).collect()
}

fn calendar_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<(WorkspaceCalendar, String)> {
    Ok((
        WorkspaceCalendar {
            id: row.get(0)?,
            name: row.get(1)?,
            color: row.get(2)?,
            default_zone: row.get(3)?,
            default_reminders: Vec::new(),
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
        },
        row.get(4)?,
    ))
}

pub(crate) fn read_calendars(
    connection: &rusqlite::Connection,
    with_held: bool,
) -> Result<Vec<WorkspaceCalendar>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT id, name, color, default_zone, default_reminders_json, created_at, updated_at \
             FROM calendars WHERE ?1 OR held = 0 ORDER BY created_at, id",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([with_held], calendar_row)
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    rows.into_iter()
        .map(|(mut calendar, reminders)| {
            calendar.default_reminders = serde_json::from_str(&reminders).map_err(json_backend)?;
            Ok(calendar)
        })
        .collect()
}

pub(crate) fn read_calendar(
    connection: &rusqlite::Connection,
    id: &str,
) -> Result<Option<WorkspaceCalendar>, StorageError> {
    Ok(read_calendars(connection, true)?
        .into_iter()
        .find(|calendar| calendar.id == id))
}

/// The calendars a snapshot shows: every local one, held or not.
pub(crate) fn snapshot_calendars(
    connection: &rusqlite::Connection,
) -> Result<Vec<CalendarRecord>, StorageError> {
    Ok(read_calendars(connection, true)?
        .into_iter()
        .map(CalendarRecord::from)
        .collect())
}

pub(crate) fn snapshot_references(
    connection: &rusqlite::Connection,
) -> Result<Vec<CalendarReference>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT source_note_id, kind, target_id, occurrence FROM calendar_references \
             ORDER BY source_note_id, kind, target_id, occurrence",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(CalendarReference {
                source_note_id: row.get(0)?,
                kind: row.get(1)?,
                target_id: row.get(2)?,
                occurrence: row.get(3)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

/// Replaces the calendar mentions of one note. Never refuses a save: a
/// mention of a missing or deleted target is still recorded.
pub(crate) fn replace_calendar_references(
    transaction: &Transaction<'_>,
    note_id: &str,
    document: &serde_json::Value,
) -> Result<(), StorageError> {
    transaction
        .execute(
            "DELETE FROM calendar_references WHERE source_note_id = ?1",
            [note_id],
        )
        .map_err(backend)?;
    for mention in calendar_mentions(document) {
        transaction
            .execute(
                "INSERT OR IGNORE INTO calendar_references \
                 (source_note_id, kind, target_id, occurrence) VALUES (?1, ?2, ?3, ?4)",
                params![note_id, mention.kind, mention.target_id, mention.occurrence],
            )
            .map_err(backend)?;
    }
    Ok(())
}

pub(crate) fn calendar_exists(
    connection: &rusqlite::Connection,
    id: &str,
) -> Result<bool, StorageError> {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM calendars WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )
        .map_err(backend)
}

pub(crate) fn event_exists(
    connection: &rusqlite::Connection,
    id: &str,
) -> Result<bool, StorageError> {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM calendar_events WHERE id = ?1)",
            [id],
            |row| row.get(0),
        )
        .map_err(backend)
}

fn row_held(
    connection: &rusqlite::Connection,
    table: &str,
    id: &str,
) -> Result<bool, StorageError> {
    let query = match table {
        "calendars" => "SELECT held FROM calendars WHERE id = ?1",
        _ => "SELECT held FROM calendar_events WHERE id = ?1",
    };
    Ok(connection
        .query_row(query, [id], |row| row.get::<_, bool>(0))
        .optional()
        .map_err(backend)?
        .unwrap_or(false))
}

/// Whether a calendar or event row exists here only, never sent.
pub(crate) fn held_row(
    connection: &rusqlite::Connection,
    kind: &str,
    id: &str,
) -> Result<bool, StorageError> {
    match kind {
        "calendar" => row_held(connection, "calendars", id),
        "calendar_event" => row_held(connection, "calendar_events", id),
        _ => Ok(false),
    }
}

fn connected(connection: &rusqlite::Connection) -> Result<bool, StorageError> {
    connection
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sync_connection WHERE singleton = 1)",
            [],
            |row| row.get(0),
        )
        .map_err(backend)
}

fn event_held_by_parents(
    connection: &rusqlite::Connection,
    event: &CalendarEvent,
) -> Result<bool, StorageError> {
    if row_held(connection, "calendars", &event.calendar_id)? {
        return Ok(true);
    }
    if let Some(series) = &event.series_id
        && row_held(connection, "calendar_events", series)?
    {
        return Ok(true);
    }
    if let Some(split) = &event.split_from
        && row_held(connection, "calendar_events", &split.series_id)?
    {
        return Ok(true);
    }
    Ok(false)
}

/// Whether a local calendar operation stays on this device: there is no
/// connection, or it creates under a held row, or it names a held row.
/// `None` for every other operation.
pub(crate) fn local_hold(
    connection: &rusqlite::Connection,
    operation: &WorkspaceOperation,
) -> Result<Option<bool>, StorageError> {
    let calendar_operation = matches!(
        operation,
        WorkspaceOperation::CreateCalendar(_)
            | WorkspaceOperation::UpdateCalendar(_)
            | WorkspaceOperation::DeleteCalendar(_)
            | WorkspaceOperation::CreateCalendarEvent(_)
            | WorkspaceOperation::ImportCalendarEvents(_)
            | WorkspaceOperation::UpdateCalendarEvent(_)
            | WorkspaceOperation::DeleteCalendarEvent(_)
            | WorkspaceOperation::SplitCalendarSeries(_)
    );
    if !calendar_operation {
        return Ok(None);
    }
    if !connected(connection)? {
        return Ok(Some(true));
    }
    Ok(Some(match operation {
        WorkspaceOperation::CreateCalendar(_) => false,
        WorkspaceOperation::UpdateCalendar(update) => {
            row_held(connection, "calendars", &update.id)?
        }
        WorkspaceOperation::DeleteCalendar(delete) => {
            row_held(connection, "calendars", &delete.id)?
        }
        WorkspaceOperation::CreateCalendarEvent(create) => {
            event_held_by_parents(connection, &create.event)?
        }
        WorkspaceOperation::ImportCalendarEvents(import) => {
            row_held(connection, "calendars", &import.calendar_id)?
                || import
                    .events
                    .iter()
                    .map(|event| event_held_by_parents(connection, event))
                    .collect::<Result<Vec<_>, _>>()?
                    .into_iter()
                    .any(|held| held)
        }
        WorkspaceOperation::UpdateCalendarEvent(update) => {
            row_held(connection, "calendar_events", &update.id)?
        }
        WorkspaceOperation::DeleteCalendarEvent(delete) => {
            row_held(connection, "calendar_events", &delete.id)?
        }
        WorkspaceOperation::SplitCalendarSeries(split) => {
            row_held(connection, "calendar_events", &split.id)?
        }
        _ => false,
    }))
}

fn insert_tombstone(
    transaction: &Transaction<'_>,
    kind: &str,
    id: &str,
    held: bool,
) -> Result<(), StorageError> {
    if held {
        return Ok(());
    }
    crate::operations::insert_terminal_tombstone(transaction, kind, id, "", None)
}

fn require(changed: usize, id: &str) -> Result<(), StorageError> {
    if changed == 0 {
        return Err(StorageError::NotFound(id.into()));
    }
    Ok(())
}

fn update_event_group(
    transaction: &Transaction<'_>,
    id: &str,
    change: &CalendarEventChange,
    at: i64,
) -> Result<(), StorageError> {
    let mut event =
        read_event(transaction, id)?.ok_or_else(|| StorageError::NotFound(id.into()))?;
    match change {
        CalendarEventChange::Time { time } => event.time = time.clone(),
        CalendarEventChange::Details { details } => event.details = details.clone(),
        CalendarEventChange::Status { status } => event.status = status.clone(),
        CalendarEventChange::Link { link } => event.link = link.clone(),
        CalendarEventChange::Calendar { calendar_id } => event.calendar_id.clone_from(calendar_id),
    }
    event.updated_at = event.updated_at.max(at);
    let held = row_held(transaction, "calendar_events", id)?;
    upsert_event(transaction, &event, held)
}

fn create_event(
    transaction: &Transaction<'_>,
    event: &CalendarEvent,
    origin: CalendarOrigin,
) -> Result<(), StorageError> {
    if origin == CalendarOrigin::Remote || !event_exists(transaction, &event.id)? {
        return upsert_event(transaction, event, origin.held());
    }
    Err(StorageError::AlreadyExists(event.id.clone()))
}

fn delete_event(
    transaction: &Transaction<'_>,
    id: &str,
    origin: CalendarOrigin,
) -> Result<(), StorageError> {
    let held = row_held(transaction, "calendar_events", id)?;
    if held {
        transaction
            .execute(
                "DELETE FROM calendar_events WHERE series_id = ?1 AND held = 1",
                [id],
            )
            .map_err(backend)?;
    }
    require(
        transaction
            .execute("DELETE FROM calendar_events WHERE id = ?1", [id])
            .map_err(backend)?,
        id,
    )?;
    insert_tombstone(
        transaction,
        "calendar_event",
        id,
        held && origin != CalendarOrigin::Remote,
    )
}

/// Applies one calendar operation. Returns false for every other operation.
pub(crate) fn apply_calendar_operation(
    transaction: &Transaction<'_>,
    operation: &WorkspaceOperation,
    origin: CalendarOrigin,
) -> Result<bool, StorageError> {
    match operation {
        WorkspaceOperation::CreateCalendar(create) => {
            if origin != CalendarOrigin::Remote
                && calendar_exists(transaction, &create.calendar.id)?
            {
                return Err(StorageError::AlreadyExists(create.calendar.id.clone()));
            }
            upsert_calendar(transaction, &create.calendar, origin.held())?;
        }
        WorkspaceOperation::UpdateCalendar(update) => {
            let mut calendar = read_calendar(transaction, &update.id)?
                .ok_or_else(|| StorageError::NotFound(update.id.clone()))?;
            match &update.change {
                CalendarChange::Name { name } => calendar.name.clone_from(name),
                CalendarChange::Color { color } => calendar.color.clone_from(color),
                CalendarChange::Defaults { zone, reminders } => {
                    calendar.default_zone.clone_from(zone);
                    calendar.default_reminders.clone_from(reminders);
                }
            }
            calendar.updated_at = calendar.updated_at.max(update.at);
            let held = row_held(transaction, "calendars", &update.id)?;
            upsert_calendar(transaction, &calendar, held)?;
        }
        WorkspaceOperation::DeleteCalendar(delete) => {
            let held = row_held(transaction, "calendars", &delete.id)?;
            require(
                transaction
                    .execute("DELETE FROM calendars WHERE id = ?1", [&delete.id])
                    .map_err(backend)?,
                &delete.id,
            )?;
            if held && origin != CalendarOrigin::Remote {
                transaction
                    .execute(
                        "DELETE FROM calendar_events WHERE calendar_id = ?1 AND held = 1",
                        [&delete.id],
                    )
                    .map_err(backend)?;
            }
            insert_tombstone(
                transaction,
                "calendar",
                &delete.id,
                held && origin != CalendarOrigin::Remote,
            )?;
        }
        WorkspaceOperation::CreateCalendarEvent(create) => {
            create_event(transaction, &create.event, origin)?;
        }
        WorkspaceOperation::ImportCalendarEvents(import) => {
            for event in &import.events {
                if origin == CalendarOrigin::Remote {
                    import_remote_event(transaction, event)?;
                } else {
                    create_event(transaction, event, origin)?;
                }
            }
        }
        WorkspaceOperation::UpdateCalendarEvent(update) => {
            update_event_group(transaction, &update.id, &update.change, update.at)?;
        }
        WorkspaceOperation::DeleteCalendarEvent(delete) => {
            delete_event(transaction, &delete.id, origin)?;
        }
        WorkspaceOperation::SplitCalendarSeries(split) => {
            create_event(transaction, &split.tail, origin)?;
            if let Some(mut head) = read_event(transaction, &split.id)? {
                head.time = split.head.as_ref().clone();
                head.updated_at = head.updated_at.max(split.at);
                let held = row_held(transaction, "calendar_events", &split.id)?;
                upsert_event(transaction, &head, held)?;
            }
            for moved in &split.moved {
                transaction
                    .execute(
                        "UPDATE calendar_events SET series_id = ?2 WHERE id = ?1 AND series_id = ?3",
                        params![moved, split.tail.id, split.id],
                    )
                    .map_err(backend)?;
            }
        }
        _ => return Ok(false),
    }
    Ok(true)
}

/// One event of a remote import, by the create rules: blocked by a tombstone
/// of itself, its series or its calendar, skipped when it exists and this
/// device's own create does not outrank it.
fn import_remote_event(
    transaction: &Transaction<'_>,
    event: &CalendarEvent,
) -> Result<bool, StorageError> {
    let blocked = crate::sync::tombstoned(transaction, "calendar_event", &event.id, "")?
        || crate::sync::tombstoned(transaction, "calendar", &event.calendar_id, "")?
        || event
            .series_id
            .as_deref()
            .map(|series| crate::sync::tombstoned(transaction, "calendar_event", series, ""))
            .transpose()?
            .unwrap_or(false);
    if blocked {
        return Ok(false);
    }
    if let Some(existing) = read_event(transaction, &event.id)?
        && (existing == *event || !row_held(transaction, "calendar_events", &event.id)?)
    {
        return Ok(false);
    }
    upsert_event(transaction, event, false)?;
    Ok(true)
}

/// The calendar part of an archive. The checkpoint omits held rows; the
/// user's own export keeps every row.
pub(crate) fn export_calendar_archive(
    connection: &rusqlite::Connection,
    with_held: bool,
) -> Result<Option<CalendarArchive>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT entity_kind, entity_id, created_at FROM sync_tombstones \
             WHERE entity_kind IN ('calendar', 'calendar_event') ORDER BY entity_kind, entity_id",
        )
        .map_err(backend)?;
    let tombstones = statement
        .query_map([], |row| {
            Ok(CalendarTombstone {
                kind: row.get(0)?,
                id: row.get(1)?,
                created_at: row.get(2)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    let archive = CalendarArchive {
        calendars: read_calendars(connection, with_held)?,
        events: read_events(connection, with_held)?,
        tombstones,
    };
    Ok((!archive.is_empty()).then_some(archive))
}

/// Writes the calendar part of an archive. Archive rows overwrite a held row
/// of the same id and clear its mark; an archive tombstone deletes it.
pub(crate) fn import_calendar_archive(
    transaction: &Transaction<'_>,
    archive: &CalendarArchive,
    held: bool,
) -> Result<(), StorageError> {
    for calendar in &archive.calendars {
        upsert_calendar(transaction, calendar, held)?;
    }
    for event in &archive.events {
        upsert_event(transaction, event, held)?;
    }
    for tombstone in &archive.tombstones {
        let table = if tombstone.kind == "calendar" {
            "DELETE FROM calendars WHERE id = ?1"
        } else {
            "DELETE FROM calendar_events WHERE id = ?1"
        };
        transaction
            .execute(table, [&tombstone.id])
            .map_err(backend)?;
        transaction
            .execute(
                "INSERT OR IGNORE INTO sync_tombstones (entity_kind, entity_id, scope_id, created_at) \
                 VALUES (?1, ?2, '', ?3)",
                params![tombstone.kind, tombstone.id, tombstone.created_at],
            )
            .map_err(backend)?;
    }
    Ok(())
}

/// Rebuilds every note's calendar mentions, as after a whole replace.
pub(crate) fn rebuild_calendar_references(
    transaction: &Transaction<'_>,
) -> Result<(), StorageError> {
    transaction
        .execute("DELETE FROM calendar_references", [])
        .map_err(backend)?;
    let mut statement = transaction
        .prepare(
            "SELECT d.note_id, d.document_json FROM documents d \
             WHERE d.document_json LIKE '%\"mention_ref\"%'",
        )
        .map_err(backend)?;
    let rows = statement
        .query_map([], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    drop(statement);
    for (note_id, json) in rows {
        if let Ok(document) = serde_json::from_str(&json) {
            replace_calendar_references(transaction, &note_id, &document)?;
        }
    }
    Ok(())
}

/// Fills the calendar mentions of notes written before the table existed,
/// once per workspace.
pub(crate) fn build_references_once(transaction: &Transaction<'_>) -> Result<(), StorageError> {
    let built = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM app_state WHERE key = 'calendar_references_built')",
            [],
            |row| row.get::<_, bool>(0),
        )
        .map_err(backend)?;
    if built {
        return Ok(());
    }
    rebuild_calendar_references(transaction)?;
    transaction
        .execute(
            "INSERT INTO app_state (key, value_json) VALUES ('calendar_references_built', 'true')",
            [],
        )
        .map_err(backend)?;
    Ok(())
}

const REPLAY_EVENTS: usize = skriuw_domain::MAX_IMPORTED_EVENTS;
const REPLAY_BYTES: usize = 256 * 1024;

/// Marks every calendar row as held: a new connection starts a log that
/// holds none of them.
pub(crate) fn hold_every_row(transaction: &Transaction<'_>) -> Result<(), StorageError> {
    transaction
        .execute_batch("UPDATE calendars SET held = 1; UPDATE calendar_events SET held = 1;")
        .map_err(backend)
}

/// A held event as an import carries it: a negative reminder on a timed
/// event reads as 0, which is what an import accepts.
fn replayable(mut event: CalendarEvent) -> CalendarEvent {
    let all_day = event.time.all_day();
    event.details.reminders = event.details.effective_reminders(all_day);
    event
}

/// Sends the rows held on this device once the gate is open: each held
/// calendar, then its held events, masters before overrides, in imports of
/// at most 100 events and 256 KiB. Clears the mark on exactly the rows it
/// enqueued, in the same transaction, so a second call sends nothing.
pub(crate) fn replicate_held_calendars(transaction: &Transaction<'_>) -> Result<(), StorageError> {
    if !connected(transaction)?
        || crate::sync::read_sync_capability(transaction)?.new_operations
            != skriuw_domain::NewOperationGate::Open
    {
        return Ok(());
    }
    let mut operations = Vec::new();
    let mut statement = transaction
        .prepare("SELECT id FROM calendars WHERE held = 1 ORDER BY created_at, id")
        .map_err(backend)?;
    let held_calendars = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)?;
    drop(statement);
    for id in &held_calendars {
        if let Some(calendar) = read_calendar(transaction, id)? {
            operations.push(WorkspaceOperation::CreateCalendar(
                skriuw_domain::CreateCalendar { calendar },
            ));
        }
    }
    let mut events: Vec<CalendarEvent> = read_events(transaction, true)?
        .into_iter()
        .filter(|event| row_held(transaction, "calendar_events", &event.id).unwrap_or(false))
        .map(replayable)
        .collect();
    events.sort_by(|left, right| {
        (
            left.series_id.is_some(),
            &left.calendar_id,
            left.created_at,
            &left.id,
        )
            .cmp(&(
                right.series_id.is_some(),
                &right.calendar_id,
                right.created_at,
                &right.id,
            ))
    });
    let mut sent_events = Vec::new();
    let mut batch: Vec<CalendarEvent> = Vec::new();
    let mut batch_bytes = 0;
    let flush = |batch: &mut Vec<CalendarEvent>, operations: &mut Vec<WorkspaceOperation>| {
        if let Some(first) = batch.first() {
            operations.push(WorkspaceOperation::ImportCalendarEvents(
                skriuw_domain::ImportCalendarEvents {
                    calendar_id: first.calendar_id.clone(),
                    events: std::mem::take(batch),
                },
            ));
        }
    };
    for event in events {
        if !calendar_exists(transaction, &event.calendar_id)? {
            continue;
        }
        let bytes = serde_json::to_vec(&event).map_err(json_backend)?.len();
        let other_calendar = batch
            .first()
            .is_some_and(|first| first.calendar_id != event.calendar_id);
        let other_kind = batch
            .first()
            .is_some_and(|first| first.series_id.is_some() != event.series_id.is_some());
        if other_calendar
            || other_kind
            || batch.len() == REPLAY_EVENTS
            || batch_bytes + bytes > REPLAY_BYTES
        {
            flush(&mut batch, &mut operations);
            batch_bytes = 0;
        }
        batch_bytes += bytes;
        sent_events.push(event.id.clone());
        batch.push(event);
    }
    flush(&mut batch, &mut operations);
    if operations.is_empty() {
        return Ok(());
    }
    let envelopes: Vec<_> = operations
        .into_iter()
        .map(skriuw_domain::WorkspaceOperationEnvelope::v1)
        .collect();
    crate::sync::enqueue_sync_operations(transaction, &envelopes)?;
    for id in &held_calendars {
        transaction
            .execute("UPDATE calendars SET held = 0 WHERE id = ?1", [id])
            .map_err(backend)?;
    }
    for id in &sent_events {
        transaction
            .execute("UPDATE calendar_events SET held = 0 WHERE id = ?1", [id])
            .map_err(backend)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{date_of_ms, previous_day};

    #[test]
    fn civil_dates_from_instants() {
        assert_eq!(date_of_ms(0), "1970-01-01");
        assert_eq!(date_of_ms(-1), "1969-12-31");
        assert_eq!(date_of_ms(1_796_000_000_000), "2026-11-30");
        assert_eq!(previous_day("2026-03-01"), "2026-02-28");
        assert_eq!(previous_day("2024-03-01"), "2024-02-29");
        assert_eq!(previous_day("1900-01-01"), "1899-12-31");
    }
}
