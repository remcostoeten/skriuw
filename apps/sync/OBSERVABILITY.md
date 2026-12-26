# Sync Worker observability

What the Worker records, the views to build on it, the alerts to set, and what
to do when one fires. The reasoning is in
[ADR-0096](../../docs/adr/0096-worker-logs-without-identifiers.md).

Nothing here is created by a deployment. Cloudflare keeps dashboards and
monitors in the account, so they are set up once by hand from this page.

## What is logged

Every line is a JSON object with a fixed `event` name. Invocation logs and
traces are off.

| `event` | Level | Fields | Meaning |
| --- | --- | --- | --- |
| `request` | log, error from 500 | `route`, `method`, `status`, `durationMs` | One per request |
| `request_failed` | error | `errorName`, `errorSource`, `errorCode` | An exception left the handler |
| `sync_request_rejected` | warn | `code`, `status`, `route`, `method`, `reason` | A sync request was refused |
| `sync_request_failed` | error | the same, plus the error fields | A sync request failed |
| `session_check_failed` | error | error fields | The session could not be read |
| `membership_lookup_failed` | error | error fields | Workspace membership could not be read |
| `provision_failed` | error | error fields | A device could not be registered |
| `account_deletion_session_check_failed` | error | error fields | Deletion stopped before it began |
| `account_deletion_auth_record_failed` | error | error fields | Data was erased but the sign-in record remains |
| `workspace_purge_failed` | error | error fields | A workspace was not erased |
| `push_reminder_rejected` | warn | `status`, `pushService` | A push service refused a reminder |
| `push_reminder_failed` | error | error fields | A reminder could not be sent |
| `reminder_delivery_failed` | error | error fields | The scheduled run failed |
| `ai_catalog_published` | log | `added`, `repriced`, `deprecated`, `missing` model names | A changed model catalog was published |
| `ai_catalog_refresh_failed` | error | error fields | The model catalog could not be refreshed |
| `auth_library` | by level | `level`, `message` (redacted), error fields | Better Auth |

`errorSource` is `d1` when the database raised the error.

`durationMs` is wall time as the Worker sees it. The Workers clock only advances
on I/O, so it measures waiting on D1, R2 and Durable Objects, not computation.
Use the platform's CPU time metric for that.

## Privacy review

No line carries a user id, workspace id, device id, operation id, share id,
email address, address of a client, request path, query, header, body or error
message. `__tests__/apps/sync/log.test.ts` and the console test in
`__tests__/apps/sync/public-api.test.ts` check this. `pushService` is the host
of a browser vendor's push service, such as `fcm.googleapis.com`.

Cloudflare itself still attaches the request ID and Ray ID to each line, and its
own edge analytics see addresses and URLs. Neither is written by this Worker.

Review this table and the tests before adding a field.

## Views

In **Workers & Pages > skriuw-v2-cloud > Observability**, save these queries, or
add them as panels of one custom dashboard with Workers logs as the dataset.

| View | Filter | Calculation | Group by |
| --- | --- | --- | --- |
| Requests | `event = request` | count | `route` |
| Error rate | `event = request` | count where `status >= 500`, against count | `route` |
| Latency | `event = request` | p50, p95, p99 of `durationMs` | `route` |
| Refusals | `event = sync_request_rejected` | count | `code` |
| Database errors | `errorSource = d1` | count | `event`, `errorCode` |
| Failures | level `error` | count | `event` |

The Worker's **Metrics** tab, and the D1, R2 and Durable Object metrics pages,
give CPU time, rows read and written, storage and Class A and B operations
without any log. Those are the numbers to compare with
[the cost model](../../docs/benchmarks/2026-12-26-hosted-cost-model.md).

## Alerts

Create each under **Alerts > Monitors** as a threshold monitor on the Workers
logs dataset, filtered to the script `skriuw-v2-cloud`, with an email or webhook
destination. Cloudflare's monitors query the dataset through its SQL API. Column
names for logged fields are discovered from the dataset, so build each filter in
the visual builder and preview it before saving.

| Alert | Filter | Fire when | Window |
| --- | --- | --- | --- |
| D1 error spike | `errorSource = d1` | count > 5 | 5 minutes |
| Server errors | `event = request`, `status >= 500` | count > 20 | 15 minutes |
| Slow sync | `event = request`, `route = sync_push` | p95 of `durationMs` > 3000 | 15 minutes |
| Erasure incomplete | `event` is `workspace_purge_failed` or `account_deletion_auth_record_failed` | count > 0 | 15 minutes |
| Reminders stopped | `event = reminder_delivery_failed` | count > 3 | 15 minutes |

Also turn on Cloudflare's usage-based billing notification for Workers, D1, R2
and Durable Objects.

The thresholds suit a small deployment with little traffic. Raise them once a
month of data shows the normal rate. Head sampling is 1, so no error is dropped;
lowering it also lowers what these alerts can see.

## When an alert fires

1. **D1 error spike.** Check [Cloudflare status](https://www.cloudflarestatus.com/),
   then the D1 metrics for the database. Group by `errorCode`. After a deploy,
   an error that names a missing table or column means a migration was not
   applied; `bun run deploy` applies them first.
2. **Server errors.** Group by `route` and open the matching `*_failed` lines.
   If it started with a deploy, roll the Worker back, keeping to the schema
   limit in [the README](README.md#deploy-order).
3. **Slow sync.** Compare with Durable Object duration and D1 latency. A single
   large workspace can hold its own object busy without affecting others.
4. **Erasure incomplete.** An account asked to be deleted and was not fully
   erased. The client can repeat the request; confirm the retry succeeded.
5. **Reminders stopped.** Check the VAPID secrets and the cron trigger.

Workers Logs are billed by ingested and stored volume. See the cost model.
