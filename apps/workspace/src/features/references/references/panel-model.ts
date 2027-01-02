import type { RendererState } from "@skriuw/renderer-core/store/types";
import { referenceKey, type ReferenceKind } from "@skriuw/renderer-core/references/types";

export type BacklinkEntry = {
  noteId: string;
  title: string;
};

export function projectReferencingNotes(
  state: RendererState,
  kind: ReferenceKind,
  targetId: string,
): BacklinkEntry[] {
  const sources = state.incomingReferences.get(referenceKey(kind, targetId)) ?? [];
  const entries: BacklinkEntry[] = [];
  for (const noteId of sources) {
    const metadata = state.metadata.get(noteId);
    if (metadata) {
      entries.push({ noteId, title: metadata.title });
    }
  }
  entries.sort((left, right) => left.title.localeCompare(right.title));
  return entries;
}

export function projectBacklinks(state: RendererState, noteId: string): BacklinkEntry[] {
  return projectReferencingNotes(state, "note", noteId).filter((entry) => entry.noteId !== noteId);
}

export function projectOutgoingNotes(state: RendererState, noteId: string): BacklinkEntry[] {
  const targets = state.outgoingReferences.get(noteId) ?? [];
  const seen = new Set<string>();
  const entries: BacklinkEntry[] = [];
  for (const target of targets) {
    if (target.kind !== "note" || target.targetId === noteId || seen.has(target.targetId)) {
      continue;
    }
    const metadata = state.metadata.get(target.targetId);
    if (!metadata) {
      continue;
    }
    seen.add(target.targetId);
    entries.push({ noteId: target.targetId, title: metadata.title });
  }
  entries.sort((left, right) => left.title.localeCompare(right.title));
  return entries;
}
