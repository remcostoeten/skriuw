# ADR-0076: On-device dictation with downloaded models

- Status: accepted
- Date: 2026-12-15
- Extends: [ADR-0039](0039-voice-transcription-seam.md)

## Context

Dictation sent every recording to Groq or Gemini, so it needed an API key and
a network connection, and the audio left the machine. The open source dictation
app Handy runs speech models on the device through `transcribe-cpp`, a Rust
binding to ggml that loads GGUF models from one pinned catalogue. The Skriuw
installer has to stay small, so no model can ship inside it.

## Decision

- **A third transcription provider, `local`.** `skriuw-transcribe-local`
  implements `AiTranscribe` with `transcribe-cpp`. The shell registers it next
  to the remote adapters, and the renderer selects it like any other model.
- **Models are downloaded in the app, never bundled.** The crate pins four
  models (Parakeet v3, Whisper Small, Whisper Large v3 Turbo, Parakeet
  English) to an immutable Hugging Face revision, size and SHA-256. A download
  is written to a `.part` file in `app_data/speech-models`, hashed while it
  streams, and renamed only when both match. Cancelling removes the partial
  file. The dictation dialog offers the download, its progress and removal
  inline.
- **The engine builds CPU-only**, except for Metal on Apple Silicon. GPU
  backends would add megabytes to every install for a task that takes seconds
  on a CPU.
- **The renderer converts audio, the backend does not.** For the local
  provider the recording is decoded and resampled by Web Audio into 16 kHz mono
  16-bit WAV, the only shape the adapter accepts. The backend therefore needs
  no audio codecs. Ten minutes of WAV stays under the 25 MB audio limit.
- **A model is loaded per recording and dropped afterwards**, so an idle app
  holds no model in memory. A recording longer than the model accepts is split
  into 30 second parts.
- **Local is listed first.** A writer without a stored choice gets free,
  offline dictation after one download. A stored remote choice is kept.
- **Dictation does not need the AI opt-in.** Raw transcription on a local
  model sends nothing anywhere, so the command, the `/dictate` slash item and
  Settings → Dictation exist on desktop with AI off. Output styles other than
  raw call the completion model, so they stay disabled until AI is on.

## Consequences

- Building the desktop app needs CMake and a C++ toolchain for
  `transcribe-cpp-sys`.
- Cutting a long recording at fixed 30 second marks can split a word. Handy cuts
  at pauses found by voice activity detection, which is the next step if this
  shows up.
- The output styles (raw, correct spelling, cleaned up, structured, to-do list,
  prompt) still run through the selected completion model. With Ollama the
  whole path stays on the device.
