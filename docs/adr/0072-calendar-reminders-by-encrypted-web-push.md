# ADR-0072: Calendar reminders reach a closed web app by encrypted Web Push

- Status: accepted
- Date: 2026-12-09
- Extends: [ADR-0043](0043-end-to-end-encrypted-sync.md)

## Context

Reminders are computed in the renderer from the local calendar. In the web app
they stop as soon as the tab is closed or frozen, which on a phone is almost
always. Only a push message from a server wakes the service worker. The
cloud cannot compute reminders itself: events reach it end-to-end encrypted.

## Decision

- **The browser schedules, the cloud only delivers.** Each browser uploads the
  reminders of its next 14 days for its own push subscription, at most 200,
  and an upload replaces the whole previous schedule. A Worker cron runs every
  minute and sends what is due.
- **Payloads are encrypted in the browser** with the aes128gcm coding of RFC
  8291 for that subscription's keys. The Worker stores the send time, the
  event start (to drop a reminder once the event began) and ciphertext. It
  never sees a title.
- **A schedule belongs to the session that uploaded it.** The subscription row
  references the Better Auth session and keeps its expiry, so signing out,
  revoking or letting that session expire, or deleting the account, stops its
  schedule without help from the device.
- **The Worker sends only to known push services** (FCM, Mozilla, Apple, WNS)
  over HTTPS, and removes a subscription the service reports gone.
- **A run claims due reminders with one `DELETE ... RETURNING`**, so
  overlapping runs never send one twice. A reminder the push service refuses
  with 429 or 5xx is put back until its event starts. The open app and the
  push share the notification tag, so the second one replaces the first
  without a second alert.
- Push is off until the deployment has `VAPID_PUBLIC_KEY` and
  `VAPID_PRIVATE_KEY`. `/health` reports `pushPublicKey`, null when off.

## Consequences

- A reminder edited on another device reaches this browser's push schedule
  only after this browser opened Skriuw again and synced.
- Reminders further than 14 days ahead arrive by push only if the app is
  opened again before then.
- The cloud learns when this browser has reminders, not what they are about.
- The desktop app keeps its local scheduler: it notifies while running, not
  while quit.
