use std::collections::HashSet;

use rusqlite::{Connection, OptionalExtension, Transaction, params};
use skriuw_domain::{
    CalendarConnection, CalendarRecord, MirrorCalendar, MirrorEventRef, MirrorPage,
};

use crate::{
    StorageError,
    calendar::{MIRROR, upsert_event_into},
    error::backend,
};

pub(crate) fn calendar_connections(
    connection: &Connection,
) -> Result<Vec<CalendarConnection>, StorageError> {
    let mut statement = connection
        .prepare(
            "SELECT id, provider, account, created_at, last_synced_at, last_error \
             FROM calendar_connections ORDER BY created_at, id",
        )
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            Ok(CalendarConnection {
                id: row.get(0)?,
                provider: row.get(1)?,
                account: row.get(2)?,
                created_at: row.get(3)?,
                last_synced_at: row.get(4)?,
                last_error: row.get(5)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn save_calendar_connection(
    connection: &Connection,
    account: &CalendarConnection,
) -> Result<(), StorageError> {
    connection
        .execute(
            "INSERT INTO calendar_connections \
             (id, provider, account, created_at, last_synced_at, last_error) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6) \
             ON CONFLICT(id) DO UPDATE SET account = excluded.account, \
             last_synced_at = excluded.last_synced_at, last_error = excluded.last_error",
            params![
                account.id,
                account.provider,
                account.account,
                account.created_at,
                account.last_synced_at,
                account.last_error
            ],
        )
        .map_err(backend)?;
    Ok(())
}

pub(crate) fn delete_calendar_connection(
    connection: &Connection,
    id: &str,
) -> Result<(), StorageError> {
    connection
        .execute("DELETE FROM calendar_connections WHERE id = ?1", [id])
        .map_err(backend)?;
    Ok(())
}

const CALENDAR_COLUMNS: &str =
    "id, connection_id, remote_id, name, color, access, default_zone, sync_token";

fn mirror_calendar(row: &rusqlite::Row<'_>) -> rusqlite::Result<MirrorCalendar> {
    Ok(MirrorCalendar {
        id: row.get(0)?,
        connection_id: row.get(1)?,
        remote_id: row.get(2)?,
        name: row.get(3)?,
        color: row.get(4)?,
        access: row.get(5)?,
        default_zone: row.get(6)?,
        sync_token: row.get(7)?,
    })
}

pub(crate) fn mirror_calendars(
    connection: &Connection,
    connection_id: &str,
) -> Result<Vec<MirrorCalendar>, StorageError> {
    let mut statement = connection
        .prepare(&format!(
            "SELECT {CALENDAR_COLUMNS} FROM mirror_calendars WHERE connection_id = ?1 \
             ORDER BY name, id"
        ))
        .map_err(backend)?;
    statement
        .query_map([connection_id], mirror_calendar)
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

/// Mirror calendars as the views list them, next to the local ones.
pub(crate) fn mirror_calendar_records(
    connection: &Connection,
) -> Result<Vec<CalendarRecord>, StorageError> {
    let mut statement = connection
        .prepare(&format!(
            "SELECT {CALENDAR_COLUMNS}, created_at, updated_at, \
             (SELECT provider FROM calendar_connections k WHERE k.id = connection_id) \
             FROM mirror_calendars ORDER BY name, id"
        ))
        .map_err(backend)?;
    statement
        .query_map([], |row| {
            let calendar = mirror_calendar(row)?;
            Ok(CalendarRecord {
                id: calendar.id,
                name: calendar.name,
                color: calendar.color,
                kind: row
                    .get::<_, Option<String>>(10)?
                    .unwrap_or_else(|| "google".into()),
                access: calendar.access,
                connection_id: Some(calendar.connection_id),
                remote_calendar_id: Some(calendar.remote_id),
                default_zone: calendar.default_zone,
                default_reminders: Vec::new(),
                created_at: row.get(8)?,
                updated_at: row.get(9)?,
            })
        })
        .map_err(backend)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(backend)
}

pub(crate) fn read_only_calendars(
    connection: &Connection,
) -> Result<HashSet<String>, StorageError> {
    let mut statement = connection
        .prepare_cached("SELECT id FROM mirror_calendars WHERE access = 'reader'")
        .map_err(backend)?;
    statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(backend)?
        .collect::<Result<HashSet<_>, _>>()
        .map_err(backend)
}

pub(crate) fn replace_mirror_calendars(
    transaction: &Transaction<'_>,
    connection_id: &str,
    calendars: &[MirrorCalendar],
    now: i64,
) -> Result<(), StorageError> {
    let kept: HashSet<&str> = calendars
        .iter()
        .map(|calendar| calendar.id.as_str())
        .collect();
    for existing in mirror_calendars(transaction, connection_id)? {
        if !kept.contains(existing.id.as_str()) {
            transaction
                .execute("DELETE FROM mirror_calendars WHERE id = ?1", [&existing.id])
                .map_err(backend)?;
        }
    }
    for calendar in calendars {
        transaction
            .execute(
                "INSERT INTO mirror_calendars (id, connection_id, remote_id, name, color, access, \
                 default_zone, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8) \
                 ON CONFLICT(id) DO UPDATE SET name = excluded.name, color = excluded.color, \
                 access = excluded.access, default_zone = excluded.default_zone, \
                 updated_at = excluded.updated_at",
                params![
                    calendar.id,
                    connection_id,
                    calendar.remote_id,
                    calendar.name,
                    calendar.color,
                    calendar.access,
                    calendar.default_zone,
                    now
                ],
            )
            .map_err(backend)?;
    }
    Ok(())
}

fn delete_by_remote_id(
    transaction: &Transaction<'_>,
    calendar_id: &str,
    remote_id: &str,
) -> Result<(), StorageError> {
    let id: Option<String> = transaction
        .query_row(
            "SELECT id FROM mirror_calendar_events WHERE calendar_id = ?1 AND remote_id = ?2",
            params![calendar_id, remote_id],
            |row| row.get(0),
        )
        .optional()
        .map_err(backend)?;
    if let Some(id) = id {
        transaction
            .execute(
                "DELETE FROM mirror_calendar_events WHERE id = ?1 OR series_id = ?1",
                [&id],
            )
            .map_err(backend)?;
    }
    Ok(())
}

pub(crate) fn apply_mirror_page(
    transaction: &Transaction<'_>,
    page: &MirrorPage,
) -> Result<(), StorageError> {
    let exists: bool = transaction
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM mirror_calendars WHERE id = ?1)",
            [&page.calendar_id],
            |row| row.get(0),
        )
        .map_err(backend)?;
    if !exists {
        return Err(StorageError::NotFound(page.calendar_id.clone()));
    }
    if page.full {
        transaction
            .execute(
                "DELETE FROM mirror_calendar_events WHERE calendar_id = ?1",
                [&page.calendar_id],
            )
            .map_err(backend)?;
    }
    for remote_id in &page.removed {
        delete_by_remote_id(transaction, &page.calendar_id, remote_id)?;
    }
    let mut ordered: Vec<_> = page.events.iter().collect();
    ordered.sort_by_key(|mirror| mirror.event.series_id.is_some());
    for mirror in ordered {
        if mirror.event.calendar_id != page.calendar_id {
            return Err(StorageError::InvalidOperation(
                "a mirrored event belongs to another calendar".into(),
            ));
        }
        upsert_event_into(transaction, MIRROR, &mirror.event, false)?;
        transaction
            .execute(
                "UPDATE mirror_calendar_events SET remote_id = ?2, remote_etag = ?3 WHERE id = ?1",
                params![mirror.event.id, mirror.remote_id, mirror.remote_etag],
            )
            .map_err(backend)?;
    }
    transaction
        .execute(
            "UPDATE mirror_calendars SET sync_token = ?2 WHERE id = ?1",
            params![page.calendar_id, page.sync_token],
        )
        .map_err(backend)?;
    Ok(())
}

pub(crate) fn mirror_event_ref(
    connection: &Connection,
    event_id: &str,
) -> Result<Option<MirrorEventRef>, StorageError> {
    connection
        .query_row(
            "SELECT e.id, c.connection_id, c.id, c.remote_id, e.remote_id, m.remote_id \
             FROM mirror_calendar_events e JOIN mirror_calendars c ON c.id = e.calendar_id \
             LEFT JOIN mirror_calendar_events m ON m.id = e.series_id WHERE e.id = ?1",
            [event_id],
            |row| {
                Ok(MirrorEventRef {
                    event_id: row.get(0)?,
                    connection_id: row.get(1)?,
                    calendar_id: row.get(2)?,
                    calendar_remote_id: row.get(3)?,
                    remote_id: row.get(4)?,
                    series_remote_id: row.get(5)?,
                })
            },
        )
        .optional()
        .map_err(backend)
}
