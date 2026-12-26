import type { RendererState } from "@skriuw/renderer-core/store/types";
import { availableNote } from "@/features/references/shell";
import { t } from "@/shared/i18n/translate";

export const WORKSPACE_GRAPH_NODE_LIMIT = 500;
export const WORKSPACE_GRAPH_EDGE_LIMIT = 1_500;

export type GraphKind = "note" | "tag" | "person";

export type WorkspaceGraphNode = {
  id: string;
  targetId: string;
  kind: GraphKind;
  label: string;
  degree: number;
};

export type WorkspaceGraphEdge = { source: number; target: number };

export type WorkspaceGraph = {
  nodes: readonly WorkspaceGraphNode[];
  edges: readonly WorkspaceGraphEdge[];
  totalNodes: number;
  totalEdges: number;
};

export type WorkspaceGraphLimits = { nodes: number; edges: number };

type Candidate = WorkspaceGraphNode & { updatedAt: number };

function entityKey(kind: GraphKind, targetId: string): string {
  return kind === "note" ? targetId : `${kind}:${targetId}`;
}

function collectNotes(state: RendererState): Map<string, Candidate> {
  const candidates = new Map<string, Candidate>();
  for (const noteId of state.noteIds) {
    if (!availableNote(state, noteId)) continue;
    const metadata = state.metadata.get(noteId);
    candidates.set(noteId, {
      id: noteId,
      targetId: noteId,
      kind: "note",
      label: metadata?.title || t("graph.untitled"),
      degree: 0,
      updatedAt: metadata?.updatedAt ?? 0,
    });
  }
  return candidates;
}

function entityCandidate(
  state: RendererState,
  kind: "tag" | "person",
  targetId: string,
): Candidate | null {
  const record = kind === "tag" ? state.tags.get(targetId) : state.people.get(targetId);
  if (record === undefined) return null;
  return {
    id: entityKey(kind, targetId),
    targetId,
    kind,
    label: kind === "tag" ? `#${record.name}` : `$${record.name}`,
    degree: 0,
    updatedAt: record.updatedAt,
  };
}

function collectLinks(
  state: RendererState,
  candidates: Map<string, Candidate>,
  includeEntities: boolean,
): [string, string][] {
  const links: [string, string][] = [];
  const seen = new Set<string>();
  const noteIds = [...candidates.keys()];
  for (const noteId of noteIds) {
    for (const target of state.outgoingReferences.get(noteId) ?? []) {
      if (target.kind !== "note" && !includeEntities) continue;
      const key = entityKey(target.kind, target.targetId);
      if (key === noteId) continue;
      let other = candidates.get(key);
      if (other === undefined && target.kind !== "note") {
        const entity = entityCandidate(state, target.kind, target.targetId);
        if (entity !== null) {
          candidates.set(key, entity);
          other = entity;
        }
      }
      if (other === undefined) continue;
      const pair = noteId < key ? `${noteId}\n${key}` : `${key}\n${noteId}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      candidates.get(noteId)!.degree += 1;
      other.degree += 1;
      links.push([noteId, key]);
    }
  }
  return links;
}

/**
 * @name projectWorkspaceGraph
 * @description The whole workspace as nodes and undirected links, capped to the
 * most connected (then most recently edited) nodes. `totalNodes` and
 * `totalEdges` report what existed before the caps, so a view can say what it
 * left out.
 *
 * @example
 * const graph = projectWorkspaceGraph(store.getState(), { includeEntities: true });
 */
export function projectWorkspaceGraph(
  state: RendererState,
  options: { includeEntities: boolean; limits?: WorkspaceGraphLimits },
): WorkspaceGraph {
  const limits = options.limits ?? {
    nodes: WORKSPACE_GRAPH_NODE_LIMIT,
    edges: WORKSPACE_GRAPH_EDGE_LIMIT,
  };
  const candidates = collectNotes(state);
  const links = collectLinks(state, candidates, options.includeEntities);
  const ranked = [...candidates.values()].sort(
    (a, b) => b.degree - a.degree || b.updatedAt - a.updatedAt || a.label.localeCompare(b.label),
  );
  const kept = ranked.slice(0, limits.nodes);
  const indexById = new Map(kept.map((node, index) => [node.id, index]));
  const edges: WorkspaceGraphEdge[] = [];
  for (const [from, to] of links) {
    const source = indexById.get(from);
    const target = indexById.get(to);
    if (source !== undefined && target !== undefined) edges.push({ source, target });
  }
  edges.sort((a, b) => a.source + a.target - (b.source + b.target));
  return {
    nodes: kept.map(({ id, targetId, kind, label, degree }) => ({
      id,
      targetId,
      kind,
      label,
      degree,
    })),
    edges: edges.slice(0, limits.edges),
    totalNodes: ranked.length,
    totalEdges: links.length,
  };
}

/**
 * @name workspaceGraphNotice
 * @description The sentence shown when the caps left something out, or null
 * when the whole workspace is drawn.
 *
 * @example
 * const notice = workspaceGraphNotice(graph);
 */
export function workspaceGraphNotice(graph: WorkspaceGraph): string | null {
  const parts: string[] = [];
  if (graph.totalNodes > graph.nodes.length) {
    parts.push(
      t("graph.showingMostConnected", { shown: graph.nodes.length, total: graph.totalNodes }),
    );
  }
  const undrawn = graph.totalEdges - graph.edges.length;
  if (undrawn > 0) {
    parts.push(t("graph.linksNotDrawn", { count: undrawn }));
  }
  return parts.length === 0 ? null : parts.join(" ");
}
