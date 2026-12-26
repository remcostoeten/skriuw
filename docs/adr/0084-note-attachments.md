# ADR-0084: Documents and audio are stored like images and video

- Status: accepted
- Date: 2026-12-26

## Context

Images and video are already content-addressed blobs next to the database,
listed in the media gallery, synced and carried by archives. Notes also need to
keep PDFs, office documents and recordings.

## Decision

Attachments reuse that path instead of getting a second one. The blob store and
the `attach_image` operation accept PDF, OpenDocument, Office Open XML, the
legacy binary Office formats and common audio containers, each recognised by
its bytes. A ZIP or compound file that is none of these is refused. No schema or
migration changes.

In a note an attachment is a `media` node of kind `file` or `audio` bound to the
blob by id, written as `[name](images/<id>)<!--skriuw-media:file-->`.

The app never opens the stored blob in another program, because an edit would
change bytes that are addressed by their hash. It offers a copy instead: a
download in the browser and a save dialog on the desktop.

## Consequences

- Operation and table names still say "image".
- A build older than this one rejects the new MIME types, so attachments need
  both sides of a sync to be current. An older device stops pulling changes at
  the first such attachment until it is updated.
- Documents have no preview. Public note links do not include attachments.
