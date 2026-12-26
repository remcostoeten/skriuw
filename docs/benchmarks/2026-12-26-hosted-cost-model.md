# Hosted cost per active account: a model

Date: 2026-12-26

**This is an estimate, not a measurement.** No production metric was read to
make it. Request and storage behaviour comes from reading the Worker, the
Durable Object and the clients. The figures marked as assumed below are guesses
until Cloudflare's metrics replace them.

Reproduce or change it with:

```bash
node tools/scripts/estimate-sync-cost.mjs
```

## Result

| Profile | Requests a month | Cost per account beyond the allowances |
| --- | --- | --- |
| Light | about 5,700 | about $0.03 |
| Typical | about 28,000 | about $0.13 |
| Heavy | about 350,000 | about $1.13 |

The Workers Paid plan costs $5 a month and includes allowances shared by all
accounts, so the bill stays at $5 until one of them is used up.

| Monthly bill | 10 accounts | 100 | 1,000 | 10,000 |
| --- | --- | --- | --- | --- |
| All light | $5 | $5 | $7 | $206 |
| All typical | $5 | $6 | $66 | $1,232 |
| All heavy | $6 | $46 | $1,053 | $11,216 |

## What drives it

- **Durable Object rows written** are the largest item, about 60% of a typical
  account. Each saved operation writes the log row, its indexes, the permanent
  operation index and the device head, and compaction later writes again.
- **Idle polling** is about 40% of a typical account's requests. A connected
  client still pulls every 60 seconds although the event socket tells it about
  changes. Raising that interval while the socket is connected is the cheapest
  saving if requests ever matter.
- **Attachments** are the first allowance a typical deployment uses up: R2
  includes 10 GB, which is about 16 typical accounts.
- **Logs** are the second largest item for a heavy account.

## Method

Per account and month:

- Each connected device hour is 60 pulls.
- Each save is one push and one pull, and each other connected device pulls
  once. Acknowledgements follow a changed cursor and at least once an hour.
- Each attachment or checkpoint chunk is two requests. An upload costs two
  Durable Object calls and one R2 Class A operation.
- Each request authorizes against D1 (session, user, deletion marker,
  membership, devices) and calls the workspace object once.
- Each request writes one log line.

The cron trigger runs 43,200 times a month for the whole deployment, inside the
included allowances.

Profiles:

| Profile | Devices | Saves a day | Active days | Attachments stored |
| --- | --- | --- | --- | --- |
| Light | 1, connected 2 h a day | 50 | 20 | 0.1 GB |
| Typical | 2, connected 8 h and 1 h a day | 200 | 22 | 0.6 GB |
| Heavy | 3, connected all month | 1,000 | 30 | 2 GB, the workspace cap |

Assumed, not measured:

| Quantity | Value |
| --- | --- |
| Worker CPU time per request | 5 ms |
| Durable Object active time per request, at 128 MB | 10 ms |
| Operations per push | 1.5 |
| D1 rows read per request | 7 |
| Durable Object rows read per request | 6 |
| Rows written per operation, including later compaction | 11 |
| Rows written per acknowledgement | 2 |
| Log event size | 1.5 KB |

The model assumes the event socket hibernates, so an idle connection is not
billed for duration. It ignores rounding up to billing units, egress (free on
these products), taxes, and abusive use.

## Prices used

Read on 2026-12-26.

| Item | Included in Paid | Beyond it |
| --- | --- | --- |
| Worker requests | 10 million | $0.30 per million |
| Worker CPU | 30 million ms | $0.02 per million ms |
| Durable Object requests | 1 million | $0.15 per million |
| Durable Object duration | 400,000 GB-s | $12.50 per million GB-s |
| Durable Object rows read and written | 25 billion, 50 million | $0.001 and $1.00 per million |
| Durable Object storage | 5 GB-month | $0.20 per GB-month |
| D1 rows read and written | 25 billion, 50 million | $0.001 and $1.00 per million |
| D1 storage | 5 GB | $0.75 per GB-month |
| R2 storage | 10 GB-month | $0.0185 per GB-month from 2027 |
| R2 Class A and B | 1 million, 10 million | $4.50 and $0.36 per million |
| Log ingestion and storage | 50 GB, 10 GB-month | $0.25 per GB, $0.10 per GB-month |

Sources: [Workers](https://developers.cloudflare.com/workers/platform/pricing/),
[Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[D1](https://developers.cloudflare.com/d1/platform/pricing/),
[R2](https://developers.cloudflare.com/r2/pricing/) and
[Observability](https://developers.cloudflare.com/observability/pricing/).

## Turning it into a measurement

After a full month of real use, take requests and CPU time from the Worker's
metrics, rows read and written from the D1 and Durable Object metrics, storage
and operations from R2, and log volume from Billable Usage. Divide by accounts
that synced that month, and replace the assumed values in the script.
