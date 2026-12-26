# ADR-0090: A task reminder is a task record field that an older writer cannot clear

- Status: accepted
- Date: 2026-12-26
- Extends: [ADR-0067](0067-field-writes-converge-by-server-order.md),
  [ADR-0070](0070-tolerant-sync-reader.md)

## Context

A due date can notify. The switch and its time have to persist in the task
record and reach other devices. `update_task` carries the whole record and
converges as one field group, so a release that predates the field drops it
when it reads a task and sends a record without it on its next edit. A plain
nullable column would then switch the reminder off on every device because
someone renamed the task on an old one.

## Decision

- `WorkspaceTask.reminder` is optional: `{ enabled, time }`, with `time` as
  local `HH:MM`.
- On `update_task`, an absent `reminder` leaves the stored one unchanged. Both
  the SQLite write and the renderer's reducer apply this.
- Switching a reminder off writes `enabled: false`. No current writer removes
  the field once it exists.
- No new operation type, no sync protocol change, and no Worker change: the
  Worker stores operations without reading task fields.
- Notifications are local. The running desktop app or browser tab shows them
  from the in-memory workspace; nothing is scheduled on a server.

## Consequences

- An older device keeps working and cannot clear a reminder. It does not show
  or fire one.
- A reminder does not fire while Skriuw is closed, unlike calendar reminders in
  the browser ([ADR-0072](0072-calendar-reminders-by-encrypted-web-push.md)).
- A moment that passed before the app started is not replayed.
- Migration 0036 adds two columns to `workspace_tasks`.
