# ADR-0069: One recurrence engine, on jiff, with its own zone database

- Status: accepted
- Date: 2026-12-02

## Context

Calendar events repeat and live in time zones. Desktop, web and phone have to
compute the same dates from the same rule, offline, and providers have to
receive rules that mean the same there. The workspace had no date dependency.

A spike compared an own engine with three crates over 30 cases that include
gaps, folds and both forms of UNTIL. The own engine passed 30, `rrule2` 27,
`rrule` 25 and `calcard` 21.

## Decision

`skriuw-recurrence` turns an event time, a rule and its exceptions into
occurrences, and nothing else computes a date from a rule. It uses jiff 1.x
with `alloc` and `tzdb-bundle-always` only: no clock, no filesystem and no
zone files of the device. The zone database is compiled in and its version is
readable, so derived instants can be rebuilt when it changes. Local time and
zone are stored, and instants are derived.

The crate is the first date dependency in the domain graph. It has no IO, so
the rule that the domain knows no operating system holds, and it joins the
crates the phone may link.

- The first date of a series is always its start, also when the rule does not
  match it, and counts towards COUNT.
- A time in a gap moves forward by the gap. A time in a fold takes the first
  instant. The key of an occurrence stays the unshifted local time.
- An all-day series ignores BYHOUR, BYMINUTE and BYSECOND, as RFC 5545 asks.
- A rule the engine cannot compute is named and its text is kept.
- A split ends the head with a local UNTIL. An instant computed with one zone
  database and read with another can fall on the other side of the split.
- A weekly rule with BYSETPOS cannot be split, because its first week is
  counted from the start of the series and the tail would change its dates.

## Consequences

- Linked into the browser worker with every public function reached, the
  crate adds 456,300 bytes raw, 160,543 gzip and 112,199 brotli, measured on
  2026-12-02 against a worker of 1,019,079 bytes brotli.
- Year boundary days follow ISO 8601 week years in BYWEEKNO, where
  python-dateutil counts them only in some years. The ten rules of 18,276 that
  differ are listed with this verdict in
  `__tests__/fixtures/recurrence/triage.json`.

- A zone database update changes the instants of future events at read time
  and migrates nothing.
- The corpus expectations come from python-dateutil and zoneinfo, which share
  no code with the engine. The browser gate compares a hash of the whole
  corpus output between native and wasm32.
