import { router, type Href } from "expo-router";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { noteHref } from "./navigation";
import { activateNote } from "./tree-actions";

/**
 * @name openNote
 * @description Opens a note and remembers the screen it was opened from, so
 * back returns there.
 *
 * @example
 * openNote(session.store, noteId, "/tasks");
 */
export function openNote(store: RendererStore, noteId: string, from: string): void {
  activateNote(store, noteId);
  router.replace(noteHref(from) as Href);
}
