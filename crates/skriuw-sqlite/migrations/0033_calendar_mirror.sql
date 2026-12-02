-- Calendars of a connected account and their events, as this device last
-- pulled them. Device-local: never in the operation log, an archive or a
-- checkpoint. Columns match the local tables so one reader serves both.
CREATE TABLE calendar_connections (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL CHECK (provider IN ('google')),
    account TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_synced_at INTEGER,
    last_error TEXT
) STRICT;

CREATE TABLE mirror_calendars (
    id TEXT PRIMARY KEY,
    connection_id TEXT NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,
    remote_id TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    access TEXT NOT NULL CHECK (access IN ('owner', 'writer', 'reader')),
    default_zone TEXT NOT NULL,
    default_reminders_json TEXT NOT NULL DEFAULT '[]',
    sync_token TEXT,
    held INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (connection_id, remote_id)
) STRICT;

CREATE TABLE mirror_calendar_events (
    id TEXT PRIMARY KEY,
    calendar_id TEXT NOT NULL REFERENCES mirror_calendars(id) ON DELETE CASCADE,
    uid TEXT NOT NULL,
    series_id TEXT,
    original_start TEXT,
    split_from TEXT,
    split_at TEXT,
    start_kind TEXT NOT NULL,
    start_local TEXT NOT NULL,
    start_tz TEXT,
    end_local TEXT NOT NULL,
    end_tz TEXT,
    first_day TEXT NOT NULL,
    last_day TEXT NOT NULL,
    rrule TEXT,
    rdates_json TEXT NOT NULL DEFAULT '[]',
    exdates_json TEXT NOT NULL DEFAULT '[]',
    title TEXT NOT NULL,
    location TEXT NOT NULL,
    transparency TEXT NOT NULL,
    reminders_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL,
    note_id TEXT,
    task_id TEXT,
    held INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    remote_id TEXT NOT NULL DEFAULT '',
    remote_etag TEXT
) STRICT;
CREATE INDEX mirror_calendar_events_days ON mirror_calendar_events(last_day, first_day)
    WHERE rrule IS NULL AND rdates_json = '[]';
CREATE INDEX mirror_calendar_events_series ON mirror_calendar_events(series_id)
    WHERE series_id IS NOT NULL;
CREATE INDEX mirror_calendar_events_calendar ON mirror_calendar_events(calendar_id);

CREATE TABLE mirror_calendar_event_details (
    event_id TEXT PRIMARY KEY REFERENCES mirror_calendar_events(id) ON DELETE CASCADE,
    description TEXT NOT NULL
) STRICT;

CREATE TABLE mirror_calendar_series_bounds (
    event_id TEXT PRIMARY KEY REFERENCES mirror_calendar_events(id) ON DELETE CASCADE,
    first_day TEXT NOT NULL,
    last_day TEXT NOT NULL,
    computable INTEGER NOT NULL,
    tzdb_version TEXT NOT NULL
) STRICT;
CREATE INDEX mirror_calendar_series_bounds_days
    ON mirror_calendar_series_bounds(last_day, first_day, event_id);
