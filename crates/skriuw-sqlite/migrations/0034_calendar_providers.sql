-- Connected accounts may be Google, Outlook or CalDAV (Apple). SQLite cannot
-- widen a CHECK in place, so the table is rebuilt; dropping it cascades into
-- the mirror tables, which are kept aside and put back.
CREATE TABLE calendar_connections_next (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL CHECK (provider IN ('google', 'outlook', 'caldav')),
    account TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_synced_at INTEGER,
    last_error TEXT
) STRICT;
INSERT INTO calendar_connections_next SELECT * FROM calendar_connections;

CREATE TEMP TABLE keep_mirror_calendars AS SELECT * FROM mirror_calendars;
CREATE TEMP TABLE keep_mirror_events AS SELECT * FROM mirror_calendar_events;
CREATE TEMP TABLE keep_mirror_details AS SELECT * FROM mirror_calendar_event_details;
CREATE TEMP TABLE keep_mirror_bounds AS SELECT * FROM mirror_calendar_series_bounds;

DROP TABLE calendar_connections;
ALTER TABLE calendar_connections_next RENAME TO calendar_connections;

INSERT INTO mirror_calendars SELECT * FROM keep_mirror_calendars;
INSERT INTO mirror_calendar_events SELECT * FROM keep_mirror_events;
INSERT INTO mirror_calendar_event_details SELECT * FROM keep_mirror_details;
INSERT INTO mirror_calendar_series_bounds SELECT * FROM keep_mirror_bounds;

DROP TABLE keep_mirror_calendars;
DROP TABLE keep_mirror_events;
DROP TABLE keep_mirror_details;
DROP TABLE keep_mirror_bounds;
