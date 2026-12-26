# ADR-0095: Content policy for the web app, and named cloud hosts

- Status: accepted
- Date: 2026-12-26

## Context

`skriuw.com` and the web app at `/app` were served without a content security
policy, although the web app renders generated markup such as diagrams. Native
clients and the renderer also decided where the session token may go by host
suffix, which trusts hosts nobody at Skriuw controls.

## Decision

### Web headers

`apps/site/public/_headers` and `headers()` in `apps/site/next.config.ts` carry
the same policy. `_headers` covers files the Cloudflare asset layer serves on its
own, and `next.config.ts` covers everything the Worker answers, so neither is
enough alone. A test keeps them equal.

The web app's policy allows its own files, WebAssembly, its three inline boot
scripts by hash, the hosted Workers, the calendar providers, the Better Auth
challenge service, and images and media from any `https` address, because notes
link to them. It allows no other inline or evaluated script.

The marketing pages allow inline script, because the framework writes its page
data into inline scripts that differ per response. They still restrict where the
page may connect, and refuse plugins and framing.

Cross-Origin-Opener-Policy is not set. Sign-in and calendar consent run in
popups that must keep their opener.

### Cloud hosts

The session token is sent over `https` only to the production and preview
Workers in `apps/sync/wrangler.jsonc`, or to the Worker named in
`VITE_SKRIUW_CLOUD_URL` or `EXPO_PUBLIC_SKRIUW_CLOUD_URL` when the app was
compiled. The release desktop policy names the two hosted Workers, and a local
desktop build adds its configured origin.

## Consequences

- A new inline script in `apps/workspace/index.html`, or an edit to one, needs
  its hash in both header files. The test names the difference.
- A new service the web app talks to has to be added to the policy, or the
  browser blocks it.
- A self-hosted build trusts its own Worker, including on its own domain,
  without trusting every other Worker on that domain. A self-hosted web app also
  adds that origin to `_headers` and `next.config.ts`.
- A debug desktop build still honours `SKRIUW_CLOUD_URL` at run time.
