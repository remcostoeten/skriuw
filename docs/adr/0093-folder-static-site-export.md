# ADR-0093: A folder publishes as a static site the writer hosts

- Status: accepted
- Date: 2026-12-26
- Extends: [ADR-0052](0052-public-note-links.md)

## Context

Public note links share one note through the Skriuw Worker. Publishing a whole
folder asks for many pages, navigation between them, and, by the usual
expectation, a custom domain and a theme. Serving that ourselves means hosting,
quotas, domain verification, certificates and moderation of third party sites,
and it would put the plaintext of a whole folder on the server.

## Decision

- **Publishing is a local export.** The desktop app writes a self-contained
  website into a directory the writer picks. The writer uploads it to any static
  host. No Skriuw server, account or network request is involved.
- **Plain files.** One HTML page per note, an `index.html` per folder, one
  `style.css`, and copies of the images and media the pages embed. There are no
  scripts, and every internal link is relative, so the site works from any path
  and straight from disk.
- **A new directory every time.** The export creates `<folder>-site`, or
  `<folder>-site (2)` and so on. It never writes into an existing directory, so
  it cannot overwrite files, and a page from an earlier export of a note that
  has since been locked cannot survive into a new one.
- **Locked notes are never included**, even while the session is unlocked
  ([ADR-0044](0044-locked-notes.md)). Locked folders cannot be published, locked
  items inside a published folder are left out of every index, and a link to a
  locked note reads "Locked note" without its title.
- **Notes are rendered from the document, not from Markdown.** All text and
  attributes are escaped, links are limited to http, https and mailto, and
  remote images are not loaded. Math renders as MathML, which needs no
  stylesheet or font.
- **Private layers stay out.** Comments, ink annotations, note properties and
  history are not published. Drawings and database views become a short
  placeholder, and diagrams are shown as their Mermaid source.
- **Theme and domain belong to the host.** The built-in stylesheet follows the
  reader's colour scheme and can be edited after export. A custom domain is set
  up with whatever host serves the files.

## Consequences

- Updating a published site means exporting again and uploading the new
  directory. There is no live mode.
- The browser build does not offer it, because it cannot write a directory.
- Attachments that are not stored in the workspace are linked by their address.
- Hosted folder publishing, built-in themes and rendered drawings remain
  possible later without changing what this export writes.
