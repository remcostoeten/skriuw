# ADR-0099: The web clipper adds notes through its own route on the loopback server

- Status: accepted
- Date: 2026-12-26

## Context

v1 had a browser extension that posted a page to the hosted API. In v2 notes
live in SQLite on the device, sync may be end-to-end encrypted, and the rules
that turn Markdown into a note live in the renderer. A server therefore cannot
create a note on the user's behalf, and an upload to the signed-in account is
not a path.

The bridge to the desktop app had these candidates:

- A `skriuw://` link. Page content does not fit reliably in a URL, and any web
  page can open one, so it cannot carry a secret.
- A downloaded file the app opens. It needs a manual step for every clip.
- A native messaging host. It is the tightest channel, but each browser needs a
  host manifest installed per operating system and package format, and an extra
  binary to ship.
- The loopback server of [ADR-0064](0064-local-mcp-server-for-agents.md). It
  already listens only on `127.0.0.1`, checks a bearer token and hands work to
  the window.

## Decision

The loopback server serves `POST /clip` beside `POST /mcp`, on the same port.

- **Off by default, separately.** The web clipper has its own switch. Either
  switch starts the listener, and a route whose switch is off answers `404`.
- **Its own token.** The clip token is not the agent token and neither opens the
  other route. A browser profile that leaks it can add notes and nothing else:
  the route reads nothing and changes nothing that exists.
- **Admission.** The `Host` must be loopback. An `Origin`, when sent, must be a
  browser extension, which refuses every web page. The token is compared in
  constant time.
- **Execution.** Rust wraps the body as `{"clip": …}` without a `method`, a shape
  no forwarded MCP request can take. The window validates it, plans a note with
  the same planner imports use, and commits it at the workspace root with the
  page address as its `Source` property.
- **Pictures.** The app downloads `https` pictures through the guarded
  downloader of [ADR-0051](0051-remote-images-at-import.md), unless remote images
  are set to stay blocked. Clipping is an explicit request for that page, so the
  `ask` setting does not prompt. A picture that fails or takes longer than 30
  seconds stays a link.
- **Extension.** `apps/clipper` is plain JavaScript with no build step. It turns
  the page into Markdown in the page and sends title, address and Markdown.

## Consequences

Clipping needs the desktop app running with its workspace open. There is no
queue: a clip that cannot be delivered is reported and can be repeated.

The browser build and the phone apps cannot receive clips.

Anything on the machine that reads the token from the extension's storage or
from `agent-server.json` can add notes, which is far less than the agent token
allows.

The extension is not in a browser store. Publishing it, and a Firefox manifest,
are separate work.
