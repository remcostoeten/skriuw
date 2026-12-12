import { pinnedNodeIds } from "@skriuw/renderer-core/store/tree";
import { activeSpaceId, nearestSpaceId } from "@skriuw/renderer-core/store/tree-view";
import type { RendererState } from "@skriuw/renderer-core/store/types";

let pinnedFor: { sourceNodes: RendererState["sourceNodes"]; ids: string[] } | null = null;

/**
 * @name selectPinnedIds
 * @description Pinned, available node ids, most recently pinned first. The last
 * result is reused while `sourceNodes` keeps its identity, so tree focus,
 * selection and other unrelated updates skip the whole-workspace pass. With a
 * space open only its own pins are listed.
 *
 * @example
 * const pinnedIds = useRendererSelector(store, selectPinnedIds, sameIdList);
 */
export function selectPinnedIds(state: RendererState): string[] {
  if (pinnedFor?.sourceNodes !== state.sourceNodes) {
    pinnedFor = {
      sourceNodes: state.sourceNodes,
      ids: pinnedNodeIds([...state.sourceNodes.values()]),
    };
  }
  const { ids } = pinnedFor;
  const spaceId = activeSpaceId(state);
  return spaceId === null
    ? ids
    : ids.filter((id) => id !== spaceId && nearestSpaceId(state, id) === spaceId);
}
