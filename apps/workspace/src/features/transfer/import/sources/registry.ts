import type { ImportSourceAdapter } from "@/features/transfer/import/parsing/bundle";
import { appleNotesSource } from "./apple-notes";
import { bearSource } from "./bear";
import { dayOneSource } from "./day-one";
import { evernoteSource } from "./evernote";
import { joplinSource } from "./joplin";
import { keepSource } from "./keep";
import { logseqSource } from "./logseq";
import { markdownSource } from "./markdown";
import { notionSource } from "./notion";
import { obsidianSource } from "./obsidian";
import { oneNoteSource } from "./onenote";
import { plainTextSource } from "./plain-text";
import { simplenoteSource } from "./simplenote";
import { skriuwV1Source } from "./skriuw-v1";
import { standardNotesSource } from "./standard-notes";

export const importSources: readonly ImportSourceAdapter[] = [
  skriuwV1Source,
  evernoteSource,
  oneNoteSource,
  joplinSource,
  keepSource,
  dayOneSource,
  standardNotesSource,
  simplenoteSource,
  bearSource,
  notionSource,
  logseqSource,
  obsidianSource,
  appleNotesSource,
  plainTextSource,
  markdownSource,
];
