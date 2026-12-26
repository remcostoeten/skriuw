# ADR-0085: Recordings are attachments, transcribed on request

- Status: accepted
- Date: 2026-12-26
- Extends: [ADR-0039](0039-voice-transcription-seam.md), [ADR-0076](0076-on-device-dictation.md), [ADR-0084](0084-note-attachments.md)

## Context

Dictation turns speech into text and throws the audio away. Some notes need to
keep what was said and get the text later, or never.

## Decision

- "Record audio" (`/record` in a note or the command palette) records with the
  dictation recorder and stores the result as an audio attachment at the caret.
  It needs no AI opt-in and no model, and works in the browser and on the
  desktop.
- The recording card offers "Transcribe" on the desktop. It uses the chosen
  dictation model with no text style, shows the transcript in an editable field,
  and writes nothing until "Insert" is pressed. The text goes under the
  recording.
- A locked note refuses recording, because attached files are not encrypted
  ([ADR-0044](0044-locked-notes.md)). A recording that was already in a note
  before it was locked can only be transcribed by an on-device model.

## Consequences

- The recorder and both bars load on first use.
- A recording stops at the dictation limit of ten minutes.
