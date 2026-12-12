import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import { nearestSpaceId, spaceIds } from "@skriuw/renderer-core/store/tree-view";
import type { RendererState } from "@skriuw/renderer-core/store/types";

let cached: {
  childrenByParent: RendererState["childrenByParent"];
  nodes: RendererState["nodes"];
  total: number;
} | null = null;

function countUnder(state: RendererState, parentId: string | null): number {
  let count = 0;
  for (const childId of state.childrenByParent.get(parentId) ?? []) {
    if (childId === JOURNAL_ROOT_ID) {
      continue;
    }
    const kind = state.nodes.get(childId)?.kind;
    if (kind === "note") {
      count += 1;
    } else if (kind === "folder") {
      count += countUnder(state, childId);
    }
  }
  return count;
}

/**
 * @name selectNoteTotal
 * @description How many notes the workspace tree holds, journal entries
 * excluded, for the sidebar tree label. Recounts only when the tree changes.
 *
 * @example
 * useRendererSelector(store, selectNoteTotal); // 128
 */
export function selectNoteTotal(state: RendererState): number {
  if (
    cached !== null &&
    cached.childrenByParent === state.childrenByParent &&
    cached.nodes === state.nodes
  ) {
    return cached.total;
  }
  const total = countUnder(state, null);
  cached = { childrenByParent: state.childrenByParent, nodes: state.nodes, total };
  return total;
}

let cachedSpaceCounts: {
  nodes: RendererState["nodes"];
  noteIds: RendererState["noteIds"];
  spaces: readonly string[];
  counts: ReadonlyMap<string, number>;
} | null = null;

/**
 * @name selectSpaceNoteCounts
 * @description How many notes each space holds. A note counts for its closest
 * space only. Recounted when the tree or the spaces change.
 *
 * @example
 * useRendererSelector(store, selectSpaceNoteCounts).get(spaceId); // 22
 */
export function selectSpaceNoteCounts(state: RendererState): ReadonlyMap<string, number> {
  const spaces = spaceIds(state);
  if (
    cachedSpaceCounts?.nodes === state.nodes &&
    cachedSpaceCounts.noteIds === state.noteIds &&
    cachedSpaceCounts.spaces === spaces
  ) {
    return cachedSpaceCounts.counts;
  }
  const counts = new Map<string, number>(spaces.map((id) => [id, 0]));
  if (spaces.length > 0) {
    for (const noteId of state.noteIds) {
      const spaceId = nearestSpaceId(state, noteId);
      if (spaceId !== null) {
        counts.set(spaceId, (counts.get(spaceId) ?? 0) + 1);
      }
    }
  }
  cachedSpaceCounts = { nodes: state.nodes, noteIds: state.noteIds, spaces, counts };
  return counts;
}
