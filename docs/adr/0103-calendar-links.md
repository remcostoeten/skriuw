# ADR-0103: A calendar link is a read-only provider on the same mirror

- Status: accepted
- Date: 2027-01-01
- Extends: [ADR-0073](0073-outlook-and-apple-calendar-accounts.md)

## Context

Google, Outlook and Apple calendars connect with a sign-in. Some work accounts
need an IT admin to allow Skriuw before that sign-in succeeds, and many
calendars have no sign-in at all: they are offered only as a link to an `.ics`
file. An Exchange or Outlook calendar shared by link is the main case.

Connected calendars also fill the calendar views with more events than people
want to see at once, and many of those events are video calls whose link sits
in the location or the notes.

## Decision

- **A fourth provider, `ics`, on the same mirror.** A calendar link is a
  connection like the others, and its events go into the same device-local
  mirror tables, so the views and the storage layer read them as they read any
  connected calendar. The link may start with `https` or `webcal`, which is
  fetched as `https`.
- **The link is a secret.** It stays in the system key store, like the refresh
  tokens and the Apple password. It never appears in an error, a log or the
  connection record.
- **Fetching is bounded.** Only `https` is fetched, also after a redirect, and
  a file above the size cap is refused. A file holds at most 20,000 events.
- **Every pull is a full pull.** A link has no sync token, so each pull, every
  five minutes, reads the whole file. It is skipped when the server or the
  content says nothing changed. A failed pull keeps the events of the last
  good one.
- **A dead link is replaced in place.** Subscribing again under the same name
  replaces a link that its server refused (any 4xx answer except 408 and 429)
  or that is gone from the key store. After any other error the old link may work again,
  so the new one becomes a second calendar.
- **Read-only.** A link offers no way to write back, so its events cannot be
  added, changed or deleted in Skriuw.
- **Desktop only.** A browser may not fetch files from other sites unless they
  allow it. Sending the link through the Skriuw server would get around that
  and reveal the calendar to the server, so the web app has no calendar links.
- **Hidden calendars are a workspace setting.** Hiding a calendar affects only
  the calendar views. It keeps syncing and its reminders still fire.
- **Meeting links are recognised on the device.** Skriuw looks for a Teams,
  Meet, Zoom or Webex link in an event's location and notes, against a fixed
  list of hosts. Nothing is sent anywhere to find it. The event panel also
  reads the call Google attaches to an event, from the answer it already
  fetches for the guests, and checks it against the same list. It is not
  written into the notes, because an edit would send it back to Google.

## Consequences

- The publisher decides how fresh the file is. Outlook may update a shared
  link late, and pulling more often does not change that.
- An event from a link shows no guests or answers.
- Whoever has the link can read the calendar. Removing it from Skriuw does not
  revoke it; only the publisher can.
- A call on a host outside the list gets no Join button until the list grows.
