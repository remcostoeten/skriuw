-- A connection may also be a calendar link (ics). Swapping the column widens
-- its CHECK without dropping the table, which would cascade into the mirror.
ALTER TABLE calendar_connections ADD COLUMN provider_next TEXT NOT NULL DEFAULT 'google'
    CHECK (provider_next IN ('google', 'outlook', 'caldav', 'ics'));
UPDATE calendar_connections SET provider_next = provider;
ALTER TABLE calendar_connections DROP COLUMN provider;
ALTER TABLE calendar_connections RENAME COLUMN provider_next TO provider;
