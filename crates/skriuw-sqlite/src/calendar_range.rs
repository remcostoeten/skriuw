use std::collections::{BTreeMap, HashMap, HashSet};

use rusqlite::{Connection, params};
use skriuw_domain::{
    CalendarEvent, CalendarEventDetail, CalendarProblem, CalendarRange, EventOccurrence,
    EventStatus,
};
use skriuw_recurrence::{
    DateKey, EventTime, ExpandOutcome, Expanded, Limits, OccurrenceKey, Series, TruncateReason,
    Window, ZoneName, canonical_zone, expand, occurrence_at, to_utc_ms,
};

use crate::{
    StorageError,
    calendar::{EVENT_COLUMNS, LOCAL, MIRROR, Tables, event_from, event_row, snapshot_calendars},
    calendar_mirror::{mirror_calendar_records, read_only_calendars},
    error::backend,
};

const MAX_RANGE_DAYS: i64 = 400;
const MAX_LINEAGE: usize = 16;

fn invalid(message: impl Into<String>) -> StorageError {
    StorageError::InvalidOperation(message.into())
}

fn series_of(event: &CalendarEvent) -> Series<'_> {
    Series {
        start: &event.time.start,
        end: &event.time.end,
        rrule: event.time.rrule.as_deref(),
        rdates: &event.time.rdates,
        exdates: &event.time.exdates,
    }
}

const fn is_master(event: &CalendarEvent) -> bool {
    event.series_id.is_none() && (event.time.rrule.is_some() || !event.time.rdates.is_empty())
}

fn date_of_key(key: &str) -> &str {
    &key[..key.len().min(10)]
}

struct Rows {
    tables: Tables,
    events: HashMap<String, CalendarEvent>,
    problems: Vec<CalendarProblem>,
}

impl Rows {
    fn load(
        &mut self,
        connection: &Connection,
        filter: &str,
        values: &[&dyn rusqlite::ToSql],
    ) -> Result<Vec<String>, StorageError> {
        let mut statement = connection
            .prepare_cached(&format!(
                "SELECT {EVENT_COLUMNS} FROM {events} e \
                 JOIN {calendars} c ON c.id = e.calendar_id \
                 LEFT JOIN {details} d ON d.event_id = e.id WHERE {filter}",
                events = self.tables.events,
                calendars = self.tables.calendars,
                details = self.tables.details,
                filter = filter
                    .replace("{events}", self.tables.events)
                    .replace("{calendars}", self.tables.calendars)
                    .replace("{bounds}", self.tables.bounds),
            ))
            .map_err(backend)?;
        let rows = statement
            .query_map(values, event_row)
            .map_err(backend)?
            .collect::<Result<Vec<_>, _>>()
            .map_err(backend)?;
        let mut ids = Vec::with_capacity(rows.len());
        for row in rows {
            let id = (row.0).0.clone();
            match event_from(row) {
                Ok(event) => {
                    ids.push(event.id.clone());
                    self.events.entry(event.id.clone()).or_insert(event);
                }
                Err(_) => self.problems.push(CalendarProblem {
                    event_id: id,
                    reason: "invalid".into(),
                }),
            }
        }
        Ok(ids)
    }
}

/// Bounds of the requested days as UTC instants in the viewer's zone.
fn range_instants(from: &str, to: &str, zone: &str) -> Result<(i64, i64), StorageError> {
    let day = |date: &str| -> Result<i64, StorageError> {
        let time = EventTime::Date {
            date: DateKey::parse(date).map_err(|error| invalid(error.0))?,
        };
        to_utc_ms(&time, zone)
            .map(|resolved| resolved.utc_ms())
            .map_err(|error| invalid(error.to_string()))
    };
    Ok((day(from)?, day(to)?))
}

fn check_range(
    connection: &Connection,
    from: &str,
    to: &str,
    zone: &str,
) -> Result<(), StorageError> {
    DateKey::parse(from).map_err(|error| invalid(error.0))?;
    DateKey::parse(to).map_err(|error| invalid(error.0))?;
    if zone != "UTC" && !matches!(canonical_zone(zone), ZoneName::Iana(_)) {
        return Err(invalid(format!("unknown time zone: {zone}")));
    }
    let days: f64 = connection
        .query_row(
            "SELECT julianday(?2) - julianday(?1)",
            params![from, to],
            |row| row.get(0),
        )
        .map_err(backend)?;
    if days <= 0.0 {
        return Err(invalid("the range ends before it starts"));
    }
    if days > MAX_RANGE_DAYS as f64 {
        return Err(invalid(format!(
            "a range spans at most {MAX_RANGE_DAYS} days"
        )));
    }
    Ok(())
}

/// The tails split from each master, by `(at, created_at, id)`. A second tail
/// at one date is a problem and is left out.
fn tails_by_head(rows: &mut Rows) -> HashMap<String, Vec<String>> {
    let mut tails: HashMap<String, Vec<&CalendarEvent>> = HashMap::new();
    for event in rows.events.values() {
        if let Some(split) = &event.split_from
            && rows.events.contains_key(&split.series_id)
        {
            tails
                .entry(split.series_id.clone())
                .or_default()
                .push(event);
        }
    }
    let mut ordered = HashMap::new();
    for (head, mut list) in tails {
        list.sort_by(|left, right| {
            let at =
                |event: &CalendarEvent| event.split_from.as_ref().map(|split| split.at.clone());
            at(left)
                .cmp(&at(right))
                .then(left.created_at.cmp(&right.created_at))
                .then(left.id.cmp(&right.id))
        });
        let mut kept: Vec<String> = Vec::new();
        let mut last_at: Option<String> = None;
        for tail in list {
            let at = tail.split_from.as_ref().map(|split| split.at.clone());
            if at.is_some() && at == last_at {
                rows.problems.push(CalendarProblem {
                    event_id: tail.id.clone(),
                    reason: "duplicate_split".into(),
                });
                continue;
            }
            last_at = at;
            kept.push(tail.id.clone());
        }
        ordered.insert(head, kept);
    }
    ordered
}

/// Where each series ends because a later segment took over: its first own
/// tail, or the next tail of the same head.
fn segment_ends(rows: &Rows, tails: &HashMap<String, Vec<String>>) -> HashMap<String, String> {
    let at_of = |id: &str| {
        rows.events
            .get(id)
            .and_then(|event| event.split_from.as_ref())
            .map(|split| split.at.clone())
    };
    let mut ends: HashMap<String, String> = HashMap::new();
    for (head, list) in tails {
        if let Some(first) = list.first().and_then(|id| at_of(id)) {
            ends.insert(head.clone(), first);
        }
        for pair in list.windows(2) {
            if let Some(next) = at_of(&pair[1]) {
                let end = ends.entry(pair[0].clone()).or_insert_with(|| next.clone());
                if next < *end {
                    *end = next;
                }
            }
        }
    }
    ends
}

/// Drops the occurrences a later segment owns: those on a later date than
/// `at`, and on that date those at or after `at` or alone on the date.
fn end_before(occurrences: Vec<Expanded>, at: &str) -> Vec<Expanded> {
    let at_date = date_of_key(at);
    let mut on_date: HashMap<&str, usize> = HashMap::new();
    for occurrence in &occurrences {
        *on_date
            .entry(date_of_key(occurrence.key.as_str()))
            .or_default() += 1;
    }
    let keep: Vec<bool> = occurrences
        .iter()
        .map(|occurrence| {
            let key = occurrence.key.as_str();
            let date = date_of_key(key);
            !(date > at_date
                || (date == at_date && (key >= at || on_date.get(date).copied() == Some(1))))
        })
        .collect();
    occurrences
        .into_iter()
        .zip(keep)
        .filter_map(|(occurrence, keep)| keep.then_some(occurrence))
        .collect()
}

fn ancestors(rows: &Rows, id: &str) -> Vec<String> {
    let mut chain = Vec::new();
    let mut seen = HashSet::from([id.to_owned()]);
    let mut current = rows.events.get(id);
    while let Some(split) = current.and_then(|event| event.split_from.as_ref()) {
        if chain.len() == MAX_LINEAGE || !seen.insert(split.series_id.clone()) {
            break;
        }
        chain.push(split.series_id.clone());
        current = rows.events.get(&split.series_id);
    }
    chain
}

struct Reader<'a> {
    zone: &'a str,
    window: Window,
    range: (i64, i64),
    output: Vec<EventOccurrence>,
}

impl Reader<'_> {
    fn push(
        &mut self,
        row: &CalendarEvent,
        calendar_id: &str,
        series: Option<(&str, &str)>,
        recurring: bool,
    ) -> Result<(), String> {
        let start = to_utc_ms(&row.time.start, self.zone)
            .map_err(|error| error.to_string())?
            .utc_ms();
        let end = to_utc_ms(&row.time.end, self.zone)
            .map_err(|error| error.to_string())?
            .utc_ms();
        let touches =
            start < self.range.1 && (end > self.range.0 || (end == start && start >= self.range.0));
        if !touches {
            return Ok(());
        }
        self.output.push(EventOccurrence {
            key: series.map_or_else(|| row.id.clone(), |(id, key)| format!("{id}@{key}")),
            event_id: row.id.clone(),
            series_id: series.map(|(id, _)| id.to_owned()),
            calendar_id: calendar_id.to_owned(),
            original_start: series.map(|(_, key)| key.to_owned()),
            start: row.time.start.clone(),
            end: row.time.end.clone(),
            start_utc: start,
            end_utc: end,
            title: row.details.title.clone(),
            location: row.details.location.clone(),
            description: row.details.description.clone(),
            status: row.status.status,
            recurring,
            editable: true,
            note_id: row.link.note_id.clone(),
            task_id: row.link.task_id.clone(),
            reminders: row.details.reminders.clone(),
        });
        Ok(())
    }

    fn push_expanded(&mut self, master: &CalendarEvent, occurrence: &Expanded) {
        self.output.push(EventOccurrence {
            key: format!("{}@{}", master.id, occurrence.key.as_str()),
            event_id: master.id.clone(),
            series_id: Some(master.id.clone()),
            calendar_id: master.calendar_id.clone(),
            original_start: Some(occurrence.key.as_str().to_owned()),
            start: occurrence.start.clone(),
            end: occurrence.end.clone(),
            start_utc: occurrence.start_utc,
            end_utc: occurrence.end_utc,
            title: master.details.title.clone(),
            location: master.details.location.clone(),
            description: master.details.description.clone(),
            status: master.status.status,
            recurring: true,
            editable: true,
            note_id: master.link.note_id.clone(),
            task_id: master.link.task_id.clone(),
            reminders: master.details.reminders.clone(),
        });
    }
}

/// Overrides per master and original start, the earliest `(created_at, id)`
/// of each date.
fn overrides_by_series(rows: &Rows) -> HashMap<String, BTreeMap<String, &CalendarEvent>> {
    let mut found: HashMap<String, BTreeMap<String, &CalendarEvent>> = HashMap::new();
    for event in rows.events.values() {
        let (Some(series), Some(original)) = (&event.series_id, &event.original_start) else {
            continue;
        };
        let slot = found
            .entry(series.clone())
            .or_default()
            .entry(original.clone())
            .or_insert(event);
        if (event.created_at, &event.id) < (slot.created_at, &slot.id) {
            *slot = event;
        }
    }
    found
}

#[allow(clippy::too_many_lines)]
fn read_series(
    reader: &mut Reader<'_>,
    rows: &Rows,
    problems: &mut Vec<CalendarProblem>,
    ends: &HashMap<String, String>,
    overrides: &HashMap<String, BTreeMap<String, &CalendarEvent>>,
    emitted: &mut HashSet<(String, String)>,
    master: &CalendarEvent,
) {
    let outcome = expand(
        &series_of(master),
        &reader.window,
        reader.zone,
        &Limits::default(),
    );
    let mut occurrences = match outcome {
        Ok(ExpandOutcome::Complete(list)) => list,
        Ok(ExpandOutcome::Truncated {
            occurrences,
            reason,
        }) => {
            problems.push(CalendarProblem {
                event_id: master.id.clone(),
                reason: match reason {
                    TruncateReason::Occurrences | TruncateReason::Steps => "truncated".into(),
                },
            });
            occurrences
        }
        Ok(ExpandOutcome::Unsupported { master: first, .. }) => {
            problems.push(CalendarProblem {
                event_id: master.id.clone(),
                reason: "unsupported_rule".into(),
            });
            first.map(|first| vec![*first]).unwrap_or_default()
        }
        Err(_) => {
            problems.push(CalendarProblem {
                event_id: master.id.clone(),
                reason: "invalid".into(),
            });
            return;
        }
    };
    if let Some(at) = ends.get(&master.id) {
        occurrences = end_before(occurrences, at);
    }
    let own = overrides.get(&master.id);
    let lineage = ancestors(rows, &master.id);
    let split_at = master.split_from.as_ref().map(|split| split.at.as_str());
    let mut by_date: HashMap<&str, usize> = HashMap::new();
    for occurrence in &occurrences {
        *by_date
            .entry(date_of_key(occurrence.key.as_str()))
            .or_default() += 1;
    }
    let inherited = |key: &str| -> Option<&CalendarEvent> {
        let at = split_at?;
        for ancestor in &lineage {
            let Some(list) = overrides.get(ancestor) else {
                continue;
            };
            if let Some(found) = list.get(key).filter(|_| key >= at) {
                return Some(found);
            }
            let date = date_of_key(key);
            if by_date.get(date).copied() == Some(1)
                && let Some((_, found)) = list
                    .range(date.to_owned()..)
                    .take_while(|(original, _)| date_of_key(original) == date)
                    .find(|(original, _)| original.as_str() >= at)
            {
                return Some(found);
            }
        }
        None
    };
    for occurrence in &occurrences {
        let key = occurrence.key.as_str();
        let replacement = own
            .and_then(|list| list.get(key).copied())
            .or_else(|| inherited(key));
        emitted.insert((master.id.clone(), key.to_owned()));
        if let Some(row) = replacement {
            emitted.insert((
                row.series_id.clone().unwrap_or_default(),
                row.original_start.clone().unwrap_or_default(),
            ));
            if row.status.status == EventStatus::Cancelled {
                continue;
            }
            if reader
                .push(row, &master.calendar_id, Some((&master.id, key)), true)
                .is_err()
            {
                problems.push(CalendarProblem {
                    event_id: row.id.clone(),
                    reason: "invalid".into(),
                });
            }
        } else if master.status.status != EventStatus::Cancelled {
            reader.push_expanded(master, occurrence);
        }
    }
}

/// Reads every occurrence that touches the days `from` to `to` (exclusive)
/// in `zone`.
pub(crate) fn read_calendar_range(
    connection: &Connection,
    from: &str,
    to: &str,
    zone: &str,
) -> Result<CalendarRange, StorageError> {
    check_range(connection, from, to, zone)?;
    let mut rows = Rows {
        tables: LOCAL,
        events: HashMap::new(),
        problems: Vec::new(),
    };
    for tables in [LOCAL, MIRROR] {
        rows.tables = tables;
        load_range(connection, &mut rows, from, to)?;
    }
    finish_range(connection, rows, from, to, zone)
}

fn load_range(
    connection: &Connection,
    rows: &mut Rows,
    from: &str,
    to: &str,
) -> Result<(), StorageError> {
    let margins: [&dyn rusqlite::ToSql; 2] = [&from, &to];
    rows.load(
        connection,
        "e.rrule IS NULL AND e.rdates_json = '[]' AND e.series_id IS NULL \
         AND e.last_day >= date(?1, '-1 day') AND e.first_day <= date(?2, '+1 day')",
        &margins,
    )?;
    let mut pending = rows.load(
        connection,
        "e.series_id IS NULL AND e.id IN (SELECT event_id FROM {bounds} \
         WHERE last_day >= date(?1, '-1 day') AND first_day <= date(?2, '+1 day'))",
        &margins,
    )?;
    let moved_in = rows.load(
        connection,
        "e.series_id IS NOT NULL AND e.last_day >= date(?1, '-1 day') \
         AND e.first_day <= date(?2, '+1 day') \
         AND EXISTS (SELECT 1 FROM {events} m JOIN {calendars} mc ON mc.id = m.calendar_id \
                     WHERE m.id = e.series_id)",
        &margins,
    )?;
    for id in moved_in {
        if let Some(series) = rows
            .events
            .get(&id)
            .and_then(|event| event.series_id.clone())
        {
            pending.extend(rows.load(connection, "e.id = ?1", &[&series])?);
        }
    }
    let mut seen: HashSet<String> = HashSet::new();
    while let Some(id) = pending.pop() {
        if !seen.insert(id.clone()) {
            continue;
        }
        let parent = rows
            .events
            .get(&id)
            .and_then(|event| event.split_from.as_ref())
            .map(|split| split.series_id.clone());
        rows.load(connection, "e.series_id = ?1", &[&id])?;
        pending.extend(rows.load(connection, "e.split_from = ?1", &[&id])?);
        if let Some(parent) = parent {
            pending.extend(rows.load(connection, "e.id = ?1", &[&parent])?);
        }
    }
    Ok(())
}

fn finish_range(
    connection: &Connection,
    mut rows: Rows,
    from: &str,
    to: &str,
    zone: &str,
) -> Result<CalendarRange, StorageError> {
    let tails = tails_by_head(&mut rows);
    let ends = segment_ends(&rows, &tails);
    let mut problems = std::mem::take(&mut rows.problems);
    let overrides = overrides_by_series(&rows);
    let mut reader = Reader {
        zone,
        window: Window {
            from: DateKey::parse(from).map_err(|error| invalid(error.0))?,
            to: DateKey::parse(to).map_err(|error| invalid(error.0))?,
        },
        range: range_instants(from, to, zone)?,
        output: Vec::new(),
    };
    let mut emitted: HashSet<(String, String)> = HashSet::new();
    let mut ids: Vec<&String> = rows.events.keys().collect();
    ids.sort();
    for id in ids {
        let event = &rows.events[id];
        if is_master(event) {
            read_series(
                &mut reader,
                &rows,
                &mut problems,
                &ends,
                &overrides,
                &mut emitted,
                event,
            );
        } else if event.series_id.is_none()
            && event.status.status != EventStatus::Cancelled
            && reader.push(event, &event.calendar_id, None, false).is_err()
        {
            problems.push(CalendarProblem {
                event_id: event.id.clone(),
                reason: "invalid".into(),
            });
        }
    }
    for (series_id, list) in &overrides {
        let Some(master) = rows.events.get(series_id) else {
            continue;
        };
        for (original, row) in list {
            if emitted.contains(&(series_id.clone(), original.clone()))
                || row.status.status == EventStatus::Cancelled
            {
                continue;
            }
            let generated = OccurrenceKey::parse(original)
                .ok()
                .and_then(|key| occurrence_at(&series_of(master), &key).ok().flatten())
                .is_some_and(|occurrence| {
                    ends.get(series_id)
                        .is_none_or(|at| !end_before(vec![occurrence], at).is_empty())
                });
            if reader
                .push(
                    row,
                    &master.calendar_id,
                    Some((series_id, original)),
                    generated,
                )
                .is_err()
            {
                problems.push(CalendarProblem {
                    event_id: row.id.clone(),
                    reason: "invalid".into(),
                });
            }
        }
    }
    let mut occurrences = reader.output;
    let read_only = read_only_calendars(connection)?;
    for occurrence in &mut occurrences {
        occurrence.editable = !read_only.contains(&occurrence.calendar_id);
    }
    occurrences.sort_by(|left, right| {
        left.start_utc
            .cmp(&right.start_utc)
            .then(right.end_utc.cmp(&left.end_utc))
            .then(left.calendar_id.cmp(&right.calendar_id))
            .then(left.key.cmp(&right.key))
    });
    occurrences.dedup_by(|left, right| left.key == right.key);
    problems.sort_by(|left, right| left.event_id.cmp(&right.event_id));
    problems.dedup();
    Ok(CalendarRange {
        from: from.to_owned(),
        to: to.to_owned(),
        zone: zone.to_owned(),
        calendars: snapshot_calendars(connection)?
            .into_iter()
            .chain(mirror_calendar_records(connection)?)
            .collect(),
        occurrences,
        problems,
    })
}

/// One event row with the overrides of its series, or `None` when it or its
/// calendar is gone.
pub(crate) fn read_calendar_event(
    connection: &Connection,
    event_id: &str,
) -> Result<Option<CalendarEventDetail>, StorageError> {
    let mut rows = Rows {
        tables: LOCAL,
        events: HashMap::new(),
        problems: Vec::new(),
    };
    if rows.load(connection, "e.id = ?1", &[&event_id])?.is_empty() {
        rows.tables = MIRROR;
        if rows.load(connection, "e.id = ?1", &[&event_id])?.is_empty() {
            return Ok(None);
        }
    }
    let event = rows
        .events
        .remove(event_id)
        .ok_or_else(|| invalid("unreadable event"))?;
    let series = event.series_id.clone().unwrap_or_else(|| event.id.clone());
    rows.load(connection, "e.series_id = ?1", &[&series])?;
    let mut overrides: Vec<CalendarEvent> = rows.events.into_values().collect();
    overrides.sort_by(|left, right| left.original_start.cmp(&right.original_start));
    let editable = !read_only_calendars(connection)?.contains(&event.calendar_id);
    Ok(Some(CalendarEventDetail {
        event,
        overrides,
        editable,
    }))
}

/// Every event row of one calendar, local or mirrored, masters first.
pub(crate) fn calendar_events(
    connection: &Connection,
    calendar_id: &str,
) -> Result<Vec<CalendarEvent>, StorageError> {
    let mut rows = Rows {
        tables: LOCAL,
        events: HashMap::new(),
        problems: Vec::new(),
    };
    for tables in [LOCAL, MIRROR] {
        rows.tables = tables;
        rows.load(connection, "e.calendar_id = ?1", &[&calendar_id])?;
    }
    let mut events: Vec<CalendarEvent> = rows.events.into_values().collect();
    events.sort_by(|left, right| {
        left.series_id
            .is_some()
            .cmp(&right.series_id.is_some())
            .then(left.id.cmp(&right.id))
    });
    Ok(events)
}
