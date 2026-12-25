# Skriuw v2 cloud

This package contains the new v2-only cloud sync data plane. It does not import
or reuse any implementation from `apps/` or `packages/`.

One SQLite-backed Durable Object owns the ordered operation log for one
workspace. Better Auth provides email/password identity on `/api/auth/*`, with
accounts and sessions stored in D1. `POST /v1/sync/provision` derives one private
workspace from the authenticated account and registers a bounded device ID;
D1-owned membership is checked again on every push and pull. Signing in does
not enable sync by itself—the desktop user must explicitly connect it.

For local development, copy `.dev.vars.example` to `.dev.vars`, replace the
secret, and apply the D1 migrations before starting Wrangler. Production uses
the D1 database `skriuw-v2-auth`, Worker
`https://skriuw-v2-cloud.remcostoeten.workers.dev`, and web app origin
`https://skriuw.com` (the `/app` path is not part of an origin). The desktop
origins are also allowlisted for Tauri. Never put `BETTER_AUTH_SECRET` in
`wrangler.jsonc`; install or rotate it with `wrangler secret put`.

`BETTER_AUTH_API_KEY` is optional and connects the deployment to the Better
Auth Infrastructure dashboard (`dash.better-auth.com`), which reads accounts,
sessions, and auth events from `/api/auth/dash/*`. It also enables `sentinel()`,
which scores sign-in attempts for credential stuffing and answers a suspicious
attempt with a proof-of-work challenge that the desktop client's
`sentinelClient()` solves. Without the key neither plugin is mounted and nothing
leaves the Worker. It is a secret: install it with
`wrangler secret put BETTER_AUTH_API_KEY`, never in `wrangler.jsonc`.

GitHub and Google sign-in are optional and each turns on when both of its
secrets exist: `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, or
`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Install them with
`wrangler secret put <NAME>`, never in `wrangler.jsonc`, or run
`tools/scripts/set-oauth-secrets.sh` to be prompted for each value and have it
written to `.dev.vars` and the Workers you pick. Register
`<BETTER_AUTH_URL>/api/auth/callback/github` and
`<BETTER_AUTH_URL>/api/auth/callback/google` as the authorized callback URLs.
`GET /health` lists the providers that are on in `authProviders`, and the
sign-in drawer shows only those. See
[cloud sync authentication](../../docs/specs/cloud-sync-authentication.md#oauth-providers).

`/v1/shares` publishes, lists, updates, and revokes the signed-in account's
public note links, and the unauthenticated `GET /shares/:id` and
`GET /shares/:id/images/:imageId` serve one to the `skriuw.com/s/<id>/` page.
Shares live in D1 table `note_share` and their images in the `SYNC_CONTENT` R2
bucket under `note-shares/`, apart from the sync log; see
[ADR-0052](../../docs/adr/0052-public-note-links.md).

The canonical wire types and bounds live in `skriuw-domain`; committed JSON
Schemas, the generated
[`WorkspaceOperation` policy](../../docs/specs/workspace-operation-sync-policy-v1.md),
and the golden fixture bridge the Rust and Workers implementations.

## Commands

```bash
bun install --frozen-lockfile
bunx wrangler d1 migrations apply skriuw-v2-auth --local
bun run check
bun run deploy:dry
```

Production deployment:

```bash
bunx wrangler secret put BETTER_AUTH_SECRET
bun run deploy
node ../../tools/scripts/verify-cloud-capabilities.mjs
```

`bun run deploy` applies the D1 migrations before deploying, because the Worker
queries the tables they create. Do not run `wrangler deploy` on its own.

## Deploy order

**The Worker ships first.** Clients read routes the Worker serves before they
can do anything with them, and the browser client deploys from `daddy` through
Vercel on every merge, so a client change that needs a new route must not be
merged before the Worker that serves it is deployed. The order is:

1. deploy the Worker (production), then
2. merge the client change to `daddy`, then
3. tag the desktop release.

`.github/workflows/deploy-cloud.yml` automates step 1 for pushes to `daddy`
that touch `apps/sync/`. It applies the D1 migrations before deploying, because
the Worker queries the tables they create. It runs only once the `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` repository secrets exist; until then it skips with a
notice and the deployment stays manual. `.github/workflows/release-v2.yml`
refuses to publish a desktop release whose capabilities the deployed Worker
does not report.

Since schema 5 the Worker must not be rolled back below it: an older Worker
cannot open a migrated workspace. `WORKER_CONTRACT` in `src/contracts.ts` is the
number clients check before they write new kinds of operation, and the deploy
workflow runs the capability check even when it has no credentials to deploy.

An acknowledge may carry `?clientCapability=<1-1000>`. The answer then includes
`lowestActiveCapability` and `activeDevices` over the devices that acknowledged
in the last 30 days, `workerContract`, and the device's `lastClientSequence`.

`GET /health` is the capability report both checks read, and
`node tools/scripts/verify-cloud-capabilities.mjs [base-url]` checks any deployment
from a workstation.

The `preview` environment is a verification-only deployment at
`https://skriuw-v2-cloud-preview.remcostoeten.workers.dev`. It owns its own D1
database (`skriuw-v2-auth-preview`), R2 bucket
(`skriuw-v2-sync-content-preview`), Durable Object storage, and
`BETTER_AUTH_SECRET`, so end-to-end runs never touch production accounts or
workspaces. Production trusts `https://skriuw.com`, the Tauri origins, and
`http://localhost:5183` for development against production. Every preview
command takes `--env preview`:

```bash
bunx wrangler secret put BETTER_AUTH_SECRET --env preview
bun run deploy:preview
```

See [the cloud sync master tracker](../../docs/specs/cloud-sync-master.md) for the
architecture, completed work, and remaining delivery sequence. The
[authentication and authorization contract](../../docs/specs/cloud-sync-authentication.md)
documents route shapes, roles, stable errors, revocation behavior, and local
setup.

## Removing a shared page

A report that breaks [the terms](https://skriuw.com/terms/) is handled with one
command. It deletes the page's text and images at once, keeps an empty record so
the same note cannot be published again, and leaves the account alone.

```bash
OPERATOR_TOKEN=... apps/sync/scripts/disable-share.sh https://skriuw.com/s/<id>/
```

Set the secret once with `wrangler secret put OPERATOR_TOKEN`, using at least 32
random characters. Without it the operator route answers 404. Apply migration
`0007_note_share_takedown.sql` before deploying.
