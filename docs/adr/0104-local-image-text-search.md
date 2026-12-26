# ADR-0104: Text in images is recognized on the device and indexed as a projection

- Status: accepted
- Date: 2026-12-26
- Extends: [ADR-0041](0041-full-text-search-index.md), [ADR-0044](0044-locked-notes.md)

## Context

Screenshots and photos pasted into notes carry words that search cannot see.
Recognizing them must not send pictures anywhere, must not weaken locked notes,
and must not grow the installer or slow startup, editing or navigation.

## Decision

- **Engine: `ocrs` on `rten`.** Both are pure Rust, MIT or Apache-2.0, and run on
  the CPU, so there is no system library or C++ toolchain to add. The crate is
  `skriuw-ocr-local`. It runs in the desktop app only.
- **Opt-in, with downloaded models.** Settings → Data & recovery turns it on,
  which downloads the two ocrs models (about 12 MB, CC BY-SA 4.0) from one
  pinned Hugging Face revision into `app_data/ocr-models`, checked by size and
  SHA-256, the approach of [ADR-0076](0076-on-device-dictation.md). That is the
  only network request. The installed models are the opt-in itself; turning it
  off removes them and every recognized word. Nothing is bundled.
- **A rebuildable, device-local projection.** `image_text` holds the text per
  image content hash with its own FTS5 index (migration 0040). It is not synced,
  not part of archives or checkpoints, and not an operation. Deleting it loses
  nothing that the images cannot give back.
- **Locked notes are excluded in the database.** An image any locked note holds
  is never listed for recognition or matched, and storing its text is refused in
  the same statement that checks the lock. Triggers delete the stored text when
  a note is locked, when a locked note gains the image, and when the last note
  drops it.
- **Search appends image matches.** Notes found by title or body keep their
  ranking. Notes found only through an image follow them, with a snippet marked
  as image text. All words of a query must appear in one image.
- **A background thread does the reading.** While enabled, it asks for unread
  images every fifteen seconds, loads the models only when there is one to
  read, reads one image at a time and drops the models when the queue is empty.
  Writes go through the storage worker like every other write. It never runs on
  an editing or navigation path.

## Consequences

- The default models read Latin script. Other scripts and handwriting are
  mostly missed.
- An image that cannot be decoded or read is stored with empty text, so it is
  not retried. Turning the feature off and on reads everything again.
- The browser build and the mobile app do not recognize text.
- Each device reads its own copy of the images, because the text does not sync.
- The embedded migration list no longer has to be contiguous, only strictly
  increasing, so migrations developed side by side can land in any order.
