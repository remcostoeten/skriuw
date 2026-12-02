import type {
  NoteProperty,
  WorkspaceNode,
  WorkspaceSnapshot,
} from "../../../../../packages/renderer-core/src/contracts/workspace";
import {
  JOURNAL_DATE_PROPERTY_ID,
  JOURNAL_ROOT_ID,
} from "../../../../../packages/renderer-core/src/journal/constants";

export type DayNote = {
  id: string;
  createdAt: number;
  deletedAt?: number;
  content?: readonly object[];
  drawing?: string;
  sealed?: boolean;
};

export const DAY = "2026-07-10";

function dateProperty(noteId: string): NoteProperty {
  return {
    noteId,
    id: JOURNAL_DATE_PROPERTY_ID,
    name: "Date",
    value: { valueVersion: 1, type: "date", value: DAY },
    options: [],
    position: 0,
  };
}

function node(values: Pick<WorkspaceNode, "id" | "kind"> & Partial<WorkspaceNode>): WorkspaceNode {
  return {
    parentId: null,
    rank: 0,
    title: values.id,
    icon: null,
    createdAt: 1,
    updatedAt: 1,
    deletedAt: null,
    pinnedAt: null,
    ...values,
  };
}

export function daySnapshot(
  notes: readonly DayNote[],
  rootDeletedAt: number | null = null,
): WorkspaceSnapshot {
  return {
    protocolVersion: 1,
    activeNoteId: null,
    nodes: [
      node({ id: JOURNAL_ROOT_ID, kind: "folder", deletedAt: rootDeletedAt }),
      ...notes.map(({ id, createdAt, deletedAt }, index) =>
        node({
          id,
          kind: "note",
          parentId: JOURNAL_ROOT_ID,
          rank: index,
          createdAt,
          deletedAt: deletedAt ?? null,
        }),
      ),
    ],
    documents: notes.map(({ id, content, drawing, sealed }) => ({
      noteId: id,
      documentJson: {
        type: "doc",
        attrs: { drawing: drawing ?? null },
        content: content ?? [{ type: "paragraph" }],
      },
      markdown: "",
      revision: 1,
      wordCount: content ? 1 : 0,
      ...(sealed ? { sealed: "sealed-body" } : {}),
    })),
    historyHeaders: [],
    settings: {
      settingsVersion: 1,
      theme: "system",
      compactSidebar: false,
      showPageIcons: true,
      rememberLastNote: true,
      editorFont: "sans",
      editorLineHeight: "1.6",
      showLineNumbers: false,
      editorPlaceholder: "",
    },
    tags: [],
    people: [],
    references: [],
    properties: notes.map(({ id }) => dateProperty(id)),
  };
}
