import type { WorkspaceSettings } from "@skriuw/renderer-core/contracts/workspace";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { seededNoteIds } from "./starter/model";

export const FIRST_RUN_SETTING = "firstRunDone";

/**
 * `offer` invites a first note, `writing` waits for words in it, `written`
 * means the path is over and only needs remembering.
 */
export type FirstRunStep = "offer" | "writing" | "written";

/**
 * @name firstRunStep
 * @description Where a visitor of the seeded preview stands on the way to a
 * note of their own, or null when the path does not apply or is over.
 *
 * @example
 * const step = firstRunStep(store.getState());
 */
export function firstRunStep(state: RendererState): FirstRunStep | null {
  if (state.settings[FIRST_RUN_SETTING] === true) return null;
  const seeded = new Set(seededNoteIds(state.settings));
  if (seeded.size === 0) return null;
  let started = false;
  for (const node of state.sourceNodes.values()) {
    if (node.kind !== "note" || node.deletedAt !== null || seeded.has(node.id)) continue;
    if ((state.documents.get(node.id)?.wordCount ?? 0) > 0) return "written";
    started = true;
  }
  return started ? "writing" : "offer";
}

export function completeFirstRun(settings: WorkspaceSettings): WorkspaceSettings {
  return { ...settings, [FIRST_RUN_SETTING]: true };
}
