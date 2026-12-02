# ADR-0071: Local calendars are synced records that converge by field group

- Status: accepted
- Date: 2026-12-02
- Extends: [ADR-0067](0067-field-writes-converge-by-server-order.md),
  [ADR-0069](0069-recurrence-engine-in-the-domain.md),
  [ADR-0070](0070-tolerant-sync-reader.md)

## Context

Calendars and events become workspace data. They must sync like notes, survive
backups and checkpoints, and never cost an older device its sync. An event has
independent parts that two devices edit at once: when it happens, what it says,
whether it is cancelled, what it links to, and which calendar holds it.

## Decision

- **Eight operations**: create, update and delete a calendar; create, import
  (1 to 100 events, create only), update and delete an event; and split a
  series. Each is a newtype variant over its own struct with
  `deny_unknown_fields`, so a newer shape is deferred by ADR-0070 and never
  trimmed.
- **An event update names one group**: `time`, `details`, `status`, `link` or
  `calendar`. Each group has its own write target, so two devices that change
  two groups both keep their change, and the same group takes the greater
  server sequence.
- **Ids are random and never derived from content.** Deleting one date of a
  series writes a cancelled override, never an EXDATE: EXDATE belongs to the
  time group, and two devices skipping two days would lose one.
- **A create adopts an existing row** when this device's own create of it
  outranks the incoming one, so two devices restored from one backup converge
  on the first create in the log. Groups a local update still outranks keep
  the local value.
- **Deletes leave children as rows.** Deleting a calendar or a master writes
  one tombstone and leaves events and overrides unreachable, so a late move or
  split lands the same on every device.
- **Held rows**: a row written while it cannot be sent (no connection, under a
  held parent, or before the gate opens) is marked `held` and never enqueued.
  When the gate opens, held calendars and their events are sent as creates and
  imports and the mark is cleared in the same transaction. A checkpoint omits
  held rows; the user's own export keeps them.
- **Archive version follows content**: 7 with calendar data, 6 without, so a
  workspace without calendars stays whole for the release before them.
- **The gate opens** when the Worker reports contract 2 and every device
  active in the last 30 days reads tolerantly (capability 1), and latches once
  the first calendar operation is written.

## Consequences

- `skriuw-domain` and `skriuw-sqlite` depend on `skriuw-recurrence` for time
  types and series bounds. The domain calls no expansion.
- After the first calendar operation reaches a log, the Worker must not be
  rolled back below contract 2.
- Reads of events (ranges, expansion, split repair) are a separate layer that
  reads these rows and writes nothing.
