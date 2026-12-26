# ADR-0096: Worker logs carry names and codes, never identifiers

- Status: accepted
- Date: 2026-12-26

## Context

The hosted Worker needs error-rate, latency and database-error views and alerts.
Cloudflare's invocation logs and traces record each request URL, and Skriuw URLs
carry workspace ids and public share ids. A share id is the only thing that
protects a public page, and workspace ids tie requests to one account even when
its content is end-to-end encrypted.

## Decision

- Invocation logs and traces are turned off. The Worker writes its own JSON
  lines: one per request, and one per handled failure.
- A request is described by a route name from a closed list. Errors are reduced
  to their type and, for D1, their code. Messages are dropped.
- Better Auth logs through the same module. Its arguments are discarded and its
  message is stripped of addresses, quoted values and long opaque strings.
- Dashboards and monitors are account configuration, described in
  [`apps/sync/OBSERVABILITY.md`](../../apps/sync/OBSERVABILITY.md).
- The Better Auth `dash` and `sentinel` plugins stay optional and off without
  `BETTER_AUTH_API_KEY`. They send account and sign-in data to a third party,
  and nothing here depends on them.

## Consequences

- A single request can no longer be followed by its URL. It can be found by the
  request ID or Ray ID Cloudflare attaches to its lines.
- There are no distributed traces. Turning them on again needs a way to keep
  identifiers out of the recorded URLs.
- A new route or event name has to be added to the list and the runbook.
