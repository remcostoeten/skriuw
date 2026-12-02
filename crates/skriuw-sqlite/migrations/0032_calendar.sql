-- Local calendars and their events. `held` marks rows that exist on this
-- device only because no operation for them was ever enqueued.
CREATE TABLE calendars (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    default_zone TEXT NOT NULL,
    default_reminders_json TEXT NOT NULL CHECK (json_valid(default_reminders_json)),
    held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)),
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
) STRICT;

-- No foreign key to calendars or notes: a deleted calendar leaves its events
-- unreachable rather than gone, so a late move out of it lands everywhere.
CREATE TABLE calendar_events (
    id TEXT PRIMARY KEY,
    calendar_id TEXT NOT NULL,
    uid TEXT NOT NULL,
    series_id TEXT,
    original_start TEXT,
    split_from TEXT,
    split_at TEXT,
    start_kind TEXT NOT NULL CHECK (start_kind IN ('date', 'floating', 'zoned', 'utc')),
    start_local TEXT NOT NULL,
    start_tz TEXT,
    end_local TEXT NOT NULL,
    end_tz TEXT,
    first_day TEXT NOT NULL,
    last_day TEXT NOT NULL,
    rrule TEXT,
    rdates_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(rdates_json)),
    exdates_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(exdates_json)),
    title TEXT NOT NULL,
    location TEXT NOT NULL,
    transparency TEXT NOT NULL CHECK (transparency IN ('busy', 'free')),
    reminders_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(reminders_json)),
    status TEXT NOT NULL CHECK (status IN ('confirmed', 'tentative', 'cancelled')),
    note_id TEXT,
    task_id TEXT,
    held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0, 1)),
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
    CHECK ((series_id IS NULL) = (original_start IS NULL)),
    CHECK ((split_from IS NULL) = (split_at IS NULL)),
    CHECK ((start_kind = 'zoned') = (start_tz IS NOT NULL))
) STRICT;

-- last_day leads: an endless series ends on 9999-12-31, and a range query
-- with last_day >= from first prunes everything that ended before it.
CREATE INDEX calendar_events_days ON calendar_events(
    last_day, first_day, id, calendar_id, start_kind, start_local, start_tz, end_local, end_tz)
    WHERE rrule IS NULL AND rdates_json = '[]';
CREATE INDEX calendar_events_series ON calendar_events(series_id, original_start)
    WHERE series_id IS NOT NULL;
CREATE INDEX calendar_events_split ON calendar_events(split_from, split_at)
    WHERE split_from IS NOT NULL;
CREATE INDEX calendar_events_calendar ON calendar_events(calendar_id);
CREATE INDEX calendar_events_held ON calendar_events(id) WHERE held = 1;
CREATE INDEX calendar_events_note ON calendar_events(note_id) WHERE note_id IS NOT NULL;
CREATE INDEX calendar_events_task ON calendar_events(task_id) WHERE task_id IS NOT NULL;

CREATE TABLE calendar_event_details (
    event_id TEXT PRIMARY KEY REFERENCES calendar_events(id) ON DELETE CASCADE,
    description TEXT NOT NULL
) STRICT;

CREATE TABLE calendar_series_bounds (
    event_id TEXT PRIMARY KEY REFERENCES calendar_events(id) ON DELETE CASCADE,
    first_day TEXT NOT NULL,
    last_day TEXT NOT NULL,
    computable INTEGER NOT NULL CHECK (computable IN (0, 1)),
    tzdb_version TEXT NOT NULL
) STRICT;
CREATE INDEX calendar_series_bounds_days
    ON calendar_series_bounds(last_day, first_day, event_id, computable);

CREATE TABLE calendar_references (
    source_note_id TEXT NOT NULL REFERENCES workspace_nodes(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('day', 'event')),
    target_id TEXT NOT NULL,
    occurrence TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (source_note_id, kind, target_id, occurrence)
) STRICT;
CREATE INDEX calendar_references_target ON calendar_references(kind, target_id);

-- SQLite cannot widen a CHECK in place, and the terminal tombstone write uses
-- INSERT OR IGNORE, so an unlisted kind would be dropped in silence. The
-- connection kind is added now so connected calendars need no rebuild.
CREATE TABLE sync_tombstones_next (
    entity_kind TEXT NOT NULL CHECK (
        entity_kind IN (
            'node', 'tag', 'person', 'note_property', 'property_template',
            'task', 'prompt', 'annotation', 'calendar', 'calendar_event',
            'calendar_connection'
        )
    ),
    entity_id TEXT NOT NULL,
    scope_id TEXT NOT NULL DEFAULT '',
    root_id TEXT,
    operation_id TEXT,
    server_sequence INTEGER CHECK (
        server_sequence IS NULL OR
        (server_sequence > 0 AND server_sequence <= 9007199254740991)
    ),
    created_at INTEGER NOT NULL CHECK (created_at >= 0),
    PRIMARY KEY (entity_kind, entity_id, scope_id)
) STRICT;

INSERT INTO sync_tombstones_next (
    entity_kind, entity_id, scope_id, root_id, operation_id, server_sequence, created_at
)
SELECT entity_kind, entity_id, scope_id, root_id, operation_id, server_sequence, created_at
FROM sync_tombstones;

DROP TABLE sync_tombstones;

ALTER TABLE sync_tombstones_next RENAME TO sync_tombstones;
