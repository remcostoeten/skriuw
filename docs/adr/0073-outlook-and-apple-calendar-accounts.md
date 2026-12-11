# ADR-0073: Outlook and Apple calendars share the Google mirror

- Status: accepted
- Date: 2026-12-10
- Extends: [ADR-0071](0071-local-calendars-converge-by-field-group.md)

## Context

Connected Google calendars live in device-local mirror tables, pulled with
sync tokens and written through one change type (`GoogleCalendarWrite`) that
the renderer builds. People also keep calendars in Outlook and iCloud.
Microsoft has OAuth with public clients and a delta API. Apple has no OAuth
for iCloud calendars: CalDAV with an app-specific password is the only way in,
and browsers cannot reach iCloud's CalDAV server.

## Decision

- **One mirror, one change type, a provider per account.** A connection
  records `google`, `outlook` or `caldav`; a mirrored calendar reads with that
  provider as its kind. `skriuw-calendar-io` maps each provider's pull into the
  same `MirrorPage` and turns the same change into that provider's request, so
  the renderer and the storage layer do not branch on provider.
- **Outlook mirrors the calendar view, not series.** Graph's delta API exists
  only for the calendar view, which lists every date of a series as its own
  event. Skriuw mirrors those dates as single events over a window from 60
  days back to 400 ahead, moved every 30 days, and edits or deletes a date on
  its own id. A new repeating event is sent with Outlook's pattern for the
  rules it can hold, and refused otherwise.
- **Apple edits the stored file.** A pull reads every event file when the
  calendar's ctag changed. A change fetches the file, edits it with
  `skriuw-ical`'s editor, which rewrites only the touched lines, and puts it
  back guarded by its ETag. Guests, alarms and fields Skriuw does not know
  survive.
- **Secrets stay in the system key store.** Outlook refresh tokens rotate and
  are saved again after each refresh; the Apple app-specific password is kept
  the same way. Apple Calendar is desktop only.

## Consequences

- Editing all dates of an Outlook series happens in Outlook; from Skriuw an
  Outlook series is a list of single dates.
- Apple pulls are full per changed calendar, from a year back. Large
  calendars cost more per change than Google's incremental pulls.
- Guests and visibility stay Google-only.
