import assert from "node:assert/strict";
import { test } from "vitest";
import { createInitialState } from "@skriuw/renderer-core/store/store";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { projectWorkspaceGraph, workspaceGraphNotice } from "@/features/graph/model";

function note(id: string, rank: number, deletedAt: number | null = null) {
  return {
    id,
    kind: "note" as const,
    parentId: null,
    rank,
    title: id,
    icon: null,
    createdAt: 1,
    updatedAt: rank,
    deletedAt,
    pinnedAt: null,
  };
}

function fixture(): RendererState {
  const state = createInitialState({
    protocolVersion: 1,
    documents: [],
    historyHeaders: [],
    activeNoteId: null,
    settings: {},
    nodes: [note("a", 1), note("b", 2), note("c", 3), note("gone", 4, 5)],
  } as never);
  return {
    ...state,
    tags: new Map([["t", { id: "t", name: "work", updatedAt: 0 }]]) as never,
    outgoingReferences: new Map([
      [
        "a",
        [
          { kind: "note", targetId: "b" },
          { kind: "note", targetId: "gone" },
          { kind: "tag", targetId: "t" },
        ],
      ],
      ["b", [{ kind: "note", targetId: "a" }]],
    ]),
  };
}

test("links are undirected, deduplicated, and skip trashed targets", () => {
  const graph = projectWorkspaceGraph(fixture(), { includeEntities: true });
  assert.deepEqual(graph.nodes.map((node) => node.id).sort(), ["a", "b", "c", "tag:t"]);
  assert.equal(graph.edges.length, 2);
  assert.equal(graph.nodes[0]!.id, "a");
  assert.equal(workspaceGraphNotice(graph), null);
});

test("tags and people can be left out", () => {
  const graph = projectWorkspaceGraph(fixture(), { includeEntities: false });
  assert.deepEqual(graph.nodes.map((node) => node.id).sort(), ["a", "b", "c"]);
  assert.equal(graph.edges.length, 1);
});

test("the node cap keeps the most connected items and says what it left out", () => {
  const graph = projectWorkspaceGraph(fixture(), {
    includeEntities: true,
    limits: { nodes: 2, edges: 10 },
  });
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.totalNodes, 4);
  assert.equal(
    workspaceGraphNotice(graph),
    "Showing the 2 most connected of 4 items. 1 link is not drawn.",
  );
});
