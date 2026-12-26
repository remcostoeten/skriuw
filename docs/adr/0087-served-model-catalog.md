# ADR-0087: The model catalog is served and listings refresh themselves

- Status: accepted
- Date: 2026-12-26
- Amends: [ADR-0033](0033-ai-provider-completion-seam.md)

## Context

The remote model catalog is `crates/skriuw-ai-remote/models.json`, embedded in
the app. A new model reaches users only with a release, the provider listing
runs only when someone presses **Refresh models**, and a retired model is never
removed. A weekly workflow that opened a pull request from models.dev would
still need a merge and a release per model, and removed nothing.

## Decision

Two independent sources are merged when the picker is read.

**The catalog is served.** The sync Worker reads `https://models.dev/api.json`
hourly from its existing cron, maps the providers Skriuw knows, applies the
bounds of `RemoteAiCatalog::validate` and stores the result. It serves it at
`GET /catalog/ai/v1` with an `ETag`. A payload that yields nothing usable keeps
the last good catalog and is logged, as is the change report. Entries upstream
stops listing are kept, because models.dev renames ids, and entries it marks
`deprecated` are listed as retired.

The desktop fetches it with `If-None-Match`, sends no key or account, validates
it in Rust and keeps it in `ai-catalog.json` beside `ai-models.json`. A stored
document that does not validate is treated as absent. The served catalog is laid
over the shipped one, which stays the offline and first-run fallback.

**Listings refresh in the background.** For every provider with a listing
endpoint, a key and current consent, the desktop runs the existing model
listing. This changes ADR-0033's rule that a listing only happens on an explicit
action: a listing sends the key but spends no tokens, and it only runs for
consented providers. **Refresh models** stays as the manual trigger.

Both run only while AI is on: once the app has settled, in idle time, and then
daily. Nothing runs on startup, navigation or typing. Consent is checked before
the keyring is touched, and a locked keyring is never asked, so a background
refresh cannot raise a prompt.

**The picker.** A provider that listed its models decides which of them are
offered, with the catalog supplying labels and prices and unknown ids shown
unpriced. A listing at the 256 entry limit may be cut off, so it removes nothing.
Retired models are never offered. When the selected model is no longer offered,
the selection moves to the provider's first model and a notice says so.

The browser build has no remote completion seam, so it keeps the shipped
catalog and fetches nothing.

## Consequences

- The desktop makes a request to the Skriuw cloud while AI is on, including for
  a local-only workspace. It carries no key, account or workspace data.
- The catalog bound rises from 256 to 1,024 entries.
- `RemoteAiCatalog` gains an optional `deprecated` list.
- The models.dev document is large. Mapping it uses Worker CPU time in the
  scheduled run, which has to fit the plan's limit.
