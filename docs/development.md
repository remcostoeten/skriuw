# Development reference

Reference detail for contributors, beyond the commands in the [README](../README.md).

## Requirements

Rust 1.95.0 (`rust-toolchain.toml` installs components via rustup), Bun 1.3, Node.js 24, Bash, and the platform dependencies required by Tauri.

## Commands

```bash
./bin/setup         # install dependencies, generate contracts, and check
./bin/dev desktop   # also: browser | site | mobile; default: desktop
./bin/check         # desktop gate; also: browser | mobile
./bin/build         # Rust workspace; also: desktop | browser | site | ci
./bin/generate      # regenerate Rust→TypeScript contracts and theme tokens
./bin/skriuw init .data/skriuw.db
```

`bin/` is the contributor interface. `scripts/` holds internal helpers and deployment automation. Commands resolve paths from the repository, so they also work when invoked from another directory. `browser` means the app in `apps/workspace/`, and `site` means the marketing site in `apps/site/`.

The default desktop check covers contracts, Rust lint and tests, renderer tests and types, retained harnesses, and cloud checks. It builds the marketing site for SEO assertions and WASM for verification. Browser checks cover the portability and browser end-to-end suites. Mobile has its own gate, and signed mobile builds go through EAS (see [Mobile builds](mobile-builds.md)).

Desktop, browser, workspace, and CI builds run the desktop gate first. The site build only builds the marketing site. `bin/setup` finishes by running the desktop gate.

`bun dev` opens the interactive menu. Package commands delegate to the same entrypoints: `bun run dev:browser`, `bun run site`, `bun run mobile`, `bun run build:browser`, and `bun run build:site`. The old `dev:raw`, `web`, `build:web`, and `bootstrap` aliases are replaced by `dev:browser`, `site`, `build:site`, and `setup` respectively.

The CLI database above is separate from the desktop app's default storage. Use `SKRIUW_DB="$PWD/.data/skriuw.db" ./bin/dev desktop` to open it in the app.

Generated contracts in `contracts/generated` are committed and drift-checked in CI. `bin/skriuw <snapshot|integrity|export|backup|restore>` provides database utilities.

### Native AI end-to-end suite

`node apps/workspace/e2e/run-native-ai.mjs` drives a real Tauri debug build through `tauri-driver` and WebKitWebDriver. It covers AI opt-in gating, the Ollama runtime and model panels, the prompt playground (including a live mid-stream cancel), and the remote-provider credential flows.

The suite needs a complete Ollama release (binary plus `lib/ollama` runners) reachable on `PATH`. It shares the real app data directory. On a machine that has already granted provider consent, move `~/.local/share/dev.skriuw.app/ai-consent.json` out of the way before a run, or the consent-gating assertions see the existing state.

The provider seam also covers a real mid-stream abort with `cargo test -p skriuw-ai-ollama cancels_a_real_completion_mid_stream -- --ignored`.

## Worktrees and test limits

Give every git worktree its own cargo target directory, which is the default.
Never point two worktrees at one `CARGO_TARGET_DIR`: crate names match, so one
worktree links another worktree's code. Each target grows to 5 to 14 GB;
`bin/clean-targets` lists them and offers to remove the ones not written to in
the last seven days.

Run Bun test suites as `bun test --parallel=2 --max-concurrency=2`, one run at a
time and never beside a build.

## Dependency checks

`tools/scripts/audit-dependencies.sh` runs `bun audit` on shipped packages and
`cargo deny` on both cargo workspaces, and CI runs it on every pull request and
weekly. An accepted advisory is listed there or in `deny.toml` with its reason.
`bun tools/scripts/third-party-notices.ts` prints the notices file.

## Layout

```text
crates/skriuw-domain       Data and operation protocol; no I/O
crates/skriuw-storage      Storage port
crates/skriuw-sqlite       Native SQLite adapter and ordered SQL migrations
crates/skriuw-sqlite-wasm  Browser SQLite-WASM/OPFS adapter and worker
crates/skriuw-runtime      Serialized backend worker and request queue
crates/skriuw-sync         Optional background cloud sync coordinator
crates/skriuw-history      Portable leased history worker
crates/skriuw-history-git  Native Git history adapter
crates/skriuw-images       Note image decoding and storage
crates/skriuw-lifecycle    Startup, shutdown, and backup rotation
crates/skriuw-fixtures     Deterministic scale fixtures
crates/skriuw-cli          Database development utility
apps/workspace             React renderer plus browser and Tauri desktop shells
apps/mobile                Expo native mobile application
apps/site                  Marketing site
apps/sync                  Cloudflare Worker authentication and sync service
packages/renderer-core     Shared renderer contracts, store, and route logic
packages/shared            Framework-independent helpers with direct subpath imports
packages/theme             Shared theme token generator and generated tokens
apps/workspace/harnesses   Retained measurement harnesses run by the build
crates/xtask               Repository automation and contract generation
contracts/generated        Generated JSON Schema
docs                       ADRs, specs, and benchmarks
bin                        Extensionless contributor commands
scripts                    Internal helpers and deployment automation
```

Inside `apps/workspace/src`, product features live under `features/` (editor, journal, references, settings, transfer, and so on). `platform/`, `store/`, `shell/`, `commands/`, `shared/`, and `contracts/` are the layers beside them, and `app/` holds startup and composition. `platform/` keeps runtime adapters in `ports/`, `browser/`, `desktop/`, and `runtime/`, where `runtime/runtime.ts` is the one place that detects the runtime and selects an adapter.

The desktop shell in `apps/workspace/src-tauri` keeps `lib.rs` as command registration, with shared state in `state.rs` and one command module per capability under `commands/`.

## Web deployment

The `skriuw-site` Cloudflare Worker (configured by `apps/site/cloudflare.config.ts`)
runs the Next.js marketing site at `https://skriuw.com/`, `/download/`,
`/local-first-notes/`, `/markdown-notes/`, `/import/`, `/docs/` and `/changelog/`,
plus the browser build at `https://skriuw.com/app/`. It is built with vinext.
`tools/scripts/build-site.sh` compiles the pinned Rust core to WASM, builds the
renderer with the `/app/` asset base, copies it into `apps/site/public/app/`, and
builds the Worker into `apps/site/.cloudflare/output`. The docs pages read
Markdown from `docs/`, `docs/adr/` and `CHANGELOG.md` through
`apps/site/src/modules/docs/generated/sources.ts`, which
`apps/site/scripts/generate-doc-sources.ts` writes before every site build
because a Worker has no filesystem. A rewrite in `apps/site/next.config.ts` serves
`/app/` from the copy. The `www.skriuw.com` and `docs.skriuw.com` hosts
permanently redirect to the apex domain, `docs.skriuw.com` itself to
`https://skriuw.com/docs/`, and the application shell stays out of search
results so crawlers land on the public product page.

`.github/workflows/deploy-site.yml` deploys from CI once the repository has the
secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SITE_GITHUB_TOKEN`
and `SITE_RA_SECRET`, and skips without them. Set the variables
`VITE_GOOGLE_CLIENT_ID`, `VITE_MICROSOFT_CLIENT_ID` and `NEXT_PUBLIC_RA_CONFIG`
too, or the build ships without calendar sign-in and analytics. Run it from the
Actions tab, or set the variable `SITE_AUTO_DEPLOY` to `true` to deploy on every
push to `daddy`.

To deploy by hand, after `tools/scripts/build-site.sh` run
`cd apps/site && bunx cf deploy --prebuilt --secrets-file <file>`, where the file
holds `GITHUB_TOKEN`, `GITHUB_REPO` and `RA_SECRET`. The Cloudflare Worker in
`apps/sync` remains the separate authentication and sync data plane. After
deployment, run `node tools/scripts/verify-web-deployment.mjs` to check the
static assets, WASM MIME type, browser bootstrap, OPFS initialization, and
browser console.

## Cloud development

The sync service is a Cloudflare Worker in `apps/sync/`. See [apps/sync/README.md](../apps/sync/README.md) for deployment. Development and release builds both use the production Worker by default. To develop against a local Worker instead, apply its D1 migrations, create `.dev.vars` from `.dev.vars.example`, and opt in when starting Tauri:

```bash
SKRIUW_DEV_CLOUD=local ./bin/dev desktop
```

`SKRIUW_DEV_CLOUD=cloud` selects the default explicitly. The development script passes the selected URL to both the renderer and native sync transport, and starts Wrangler only for `local`. Set `SKRIUW_CLOUD_URL` for a custom preview Worker. The development script forwards that URL to Vite as well. A release build, including the browser WASM, trusts a custom Worker only when it was compiled with `VITE_SKRIUW_CLOUD_URL` set to it ([ADR-0095](adr/0095-content-policy-and-trusted-cloud-hosts.md)).

The Worker only answers origins in `AUTH_TRUSTED_ORIGINS` (403 otherwise). Production trusts `https://skriuw.com`, the Tauri origins, and the fixed `http://localhost:5183` development origin. For end-to-end runs against isolated real infrastructure, use the `preview` environment, which has its own D1, R2 and Durable Object storage:

```bash
bun --cwd apps/sync run check
bun --cwd apps/sync run deploy:preview
```

The Worker is deployed before the clients that need it, never after: the
browser client deploys from `daddy` through Vercel on every merge, so a client
change that depends on a new Worker route must not be merged first. See
[the deploy order](../apps/sync/README.md#deploy-order). `GET /health` reports the
deployment's supported sync protocol versions, workspace schema version, and
routes; `node tools/scripts/verify-cloud-capabilities.mjs [base-url]` checks a
deployment against what current clients require and is the same check the
release workflow runs before publishing.
