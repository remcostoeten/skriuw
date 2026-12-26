# Threat model

What Skriuw protects, where untrusted input enters, and what stops it. Open
findings are tracked privately until they are fixed. Report a problem as
described in [SECURITY.md](../../.github/SECURITY.md).

## What is protected

| Data | Where it lives | Protection |
| --- | --- | --- |
| Notes on a device | Local SQLite or browser storage | The operating system's account and disk encryption. Skriuw adds none. |
| Locked notes | Same database, sealed | Their own key from a PIN or passphrase ([ADR-0044](../adr/0044-locked-notes.md)) |
| Synced content | Skriuw's server | Encrypted in transit. End to end only when the owner turns it on ([ADR-0043](../adr/0043-end-to-end-encrypted-sync.md)). |
| Public links | Skriuw's server | None beyond an unguessable address. Plaintext by design ([ADR-0052](../adr/0052-public-note-links.md)). |
| Session and AI provider keys | Platform keystore | Never in the database or exports |

Out of scope: an attacker who controls the unlocked device or its user account,
and a compromised operating system.

## Untrusted input

| Entry | What it could try | What stops it |
| --- | --- | --- |
| Portable workspace archive | A file large enough to exhaust memory | Regular files only, at most 2 GiB, checked before and while reading (`src-tauri/src/maintenance/archive.rs`) |
| Provider and Markdown import (zip) | Path traversal, symlinks, zip bombs | `enclosed_name`, symlink and duplicate refusal, limits of 20,000 entries, 128 MiB a file, 1 GiB in total and 64 levels (`src-tauri/src/commands/transfer.rs`) |
| Imported and synced documents | Script or markup in a note | Documents are parsed into the editor schema, which has no raw HTML node |
| Math | Commands that load or link | KaTeX with `trust: false` |
| Mermaid diagrams | Markup in the generated SVG | The renderer escapes labels, script and handler attributes are stripped, and the desktop and web content policies block inline script |
| Image from a web address | Requests into the local network, huge files | HTTPS only, private and loopback addresses refused, the resolved address is pinned, 4 redirects, 25 MiB (`src-tauri/src/remote_media.rs`) |
| Public shared pages | Script on skriuw.com, hostile links | Raw HTML is escaped and links are limited to http, https and mailto (`apps/site/src/modules/shared-note/render-markdown.ts`, tested) |
| Local agent server | Another program or a web page reading notes | Off by default, loopback only, bearer token, other origins refused, locked notes refused ([ADR-0064](../adr/0064-local-mcp-server-for-agents.md)) |
| Sync service responses | Forged or altered content | Protocol validation. With encryption on, sealed content that does not open is refused and plaintext is never accepted. |
| Updates | A replaced installer | The updater installs only what the signing key signed ([key custody](../../.github/UPDATER-KEY.md)) |

## Desktop shell permissions

The single capability allows window controls, file dialogs, notifications, deep
links, opening `http` and `https` addresses in the browser, the updater and a
restart. It grants the page no file system or shell access. The asset protocol
is enabled with an empty static scope. The content policy allows scripts only
from the app itself and connections only to the hosted sync Workers, Better Auth
and GitHub.

## Web headers

The web app and the site send a content security policy, refuse framing and
plugins, and disable MIME sniffing
([ADR-0095](../adr/0095-content-policy-and-trusted-cloud-hosts.md)).

## Abuse of the hosted service

Sign-in and sync requests are rate limited, storage per workspace is capped, and
a shared page can be removed by ID ([terms](https://skriuw.com/terms/)).
