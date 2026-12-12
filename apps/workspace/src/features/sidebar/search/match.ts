import { activeSpaceId, nearestSpaceId, spaceIds } from "@skriuw/renderer-core/store/tree-view";
import type { NodeRecord, RendererState } from "@skriuw/renderer-core/store/types";

export type SidebarSearchResults = {
  folders: readonly NodeRecord[];
  notes: readonly NodeRecord[];
  folderTotal: number;
  noteTotal: number;
};

export type SpaceSearchGroup = {
  /** Null gathers matches outside every space. */
  spaceId: string | null;
  results: SidebarSearchResults;
};

/**
 * @name searchSpaces
 * @description Title search split by space: the open space first, the other
 * spaces in switcher order, then matches outside every space. Groups without a
 * match are left out.
 * @example
 * searchSpaces(store.getState(), "migration", 10)[0]?.spaceId;
 */
export function searchSpaces(
  state: RendererState,
  query: string,
  limit: number,
  allowedNoteIds: ReadonlySet<string> | null = null,
): SpaceSearchGroup[] {
  const orders = new Map<string | null, string[]>();
  for (const id of state.nodeOrder) {
    const spaceId = nearestSpaceId(state, id);
    const order = orders.get(spaceId);
    if (order) {
      order.push(id);
    } else {
      orders.set(spaceId, [id]);
    }
  }
  const open = activeSpaceId(state);
  const others = spaceIds(state).filter((id) => id !== open);
  return [...(open === null ? others : [open, ...others]), null]
    .map((spaceId) => ({
      spaceId,
      results: searchSidebarNodes(
        state.nodes,
        orders.get(spaceId) ?? [],
        query,
        limit,
        allowedNoteIds,
      ),
    }))
    .filter(({ results }) => results.folderTotal + results.noteTotal > 0);
}

/**
 * Title search over the tree. `allowedNoteIds` carries a resolved relationship
 * filter (`#tag`, `$person`): when present only those notes qualify and
 * folders drop out entirely, since a folder carries no references of its own.
 * A filtered search with no free text lists the whole filtered set.
 */
export function searchSidebarNodes(
  nodes: ReadonlyMap<string, NodeRecord>,
  nodeOrder: readonly string[],
  query: string,
  limit: number,
  allowedNoteIds: ReadonlySet<string> | null = null,
): SidebarSearchResults {
  const normalizedQuery = query.trim().toLowerCase();
  const folders: NodeRecord[] = [];
  const notes: NodeRecord[] = [];
  let folderTotal = 0;
  let noteTotal = 0;
  if (!normalizedQuery && allowedNoteIds === null) {
    return { folders, notes, folderTotal, noteTotal };
  }
  for (const id of nodeOrder) {
    const node = nodes.get(id);
    if (!node || (normalizedQuery && !node.title.toLowerCase().includes(normalizedQuery))) {
      continue;
    }
    if (allowedNoteIds !== null && (node.kind !== "note" || !allowedNoteIds.has(id))) {
      continue;
    }
    if (node.kind === "folder") {
      folderTotal += 1;
      if (folders.length < limit) {
        folders.push(node);
      }
    } else {
      noteTotal += 1;
      if (notes.length < limit) {
        notes.push(node);
      }
    }
  }
  return { folders, notes, folderTotal, noteTotal };
}
