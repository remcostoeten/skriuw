# ADR-0067: Field writes converge by server order

- Status: accepted
- Date: 2026-12-01
- Extends: [ADR-0037](0037-automatic-sync-convergence.md)

## Context

ADR-0037 made documents converge: the greatest server sequence wins on every
device, and a local write without a sequence wins until it has one. Every
other field applied whatever arrived. A device pushes before it pulls, so when
two devices renamed the same note offline, the one whose write reached the
server last then pulled the older rename and applied it over its own newer
one. The two devices kept different titles for good.

## Decision

- **One rule for every field.** The domain names the field groups each
  operation writes. An incoming write is superseded when this device has a
  later write of the same group: unsent, blocked, or acknowledged above the
  incoming sequence.
- **Heads stay small.** A head is stored only for an acknowledged local write
  above the pull cursor and removed when the cursor passes it.
- **Trash is one field.** A remote write to another field lands in the trash.
  Placement follows the parent. An anchor that is gone means last.
- **A task and its body are two decisions.** The record follows the field
  rule and the body follows the document rules, whatever happened to the
  other.
- **A cover write sets the whole cover.** Setting an image or a gradient
  clears the other and resets the crop, also when the same image is set again.
  The old rule kept values depending on what was stored, which cannot converge.
- **Discard restores the logged value**, so a discarded write leaves no
  private value behind.
- **A restored backup pulls first.** It renumbers its queue after the last
  client sequence the log or the server shows, and parks unsent work when the
  log no longer reaches back far enough.

## Consequences

- No operation changed, so older and newer builds exchange the same log. The
  fix holds between upgraded devices only.
- Migration 0030 cannot be reverted. A wrong decision is corrected by a build
  that stops setting `local_write_outranks`.
- A restored device that needs the server's answer waits until the Worker
  reports the last client sequence it has.
- Sibling order, reorders next to an add, independently created IDs, moves
  that form a cycle, and a detach next to a body edit can still differ. The
  [convergence specification](../specs/sync-convergence-v1.md) lists them.
