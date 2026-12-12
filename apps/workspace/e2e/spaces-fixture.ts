import type { WorkspaceNode, WorkspaceSnapshot } from "@skriuw/renderer-core/contracts/workspace";
import { createWorkflowSnapshot } from "./fixture";

const now = 1_753_000_000_000;
const LOG_COUNT = 150;

type Seed = [title: string, children?: Seed[]];

const TREE: Seed[] = [
  [
    "Work",
    [
      [
        "Ferry booking redesign",
        [
          ["Passenger research", [["Interview notes: commuters on the early crossing"]]],
          ["Project outline"],
          [
            "Questions for the harbour authority about departure boards, gate changes and delays during ice season",
          ],
        ],
      ],
      ["Timetable API", [["Data migration plan"], ["Rate limits"]]],
      ["Call back about the pier signs"],
    ],
  ],
  ["Personal", [["Garden", [["What to sow in March"]]], ["Birthday ideas"]]],
  [
    "Agents",
    [
      [
        "Run logs",
        Array.from({ length: LOG_COUNT }, (_, index): Seed => [`Link check ${index + 1}`]),
      ],
      ["Prompts", [["Review a migration before it runs"]]],
    ],
  ],
  ["Loose note"],
];

/**
 * @name createSpacesSnapshot
 * @description A workspace of three areas in one tree, one folder with 150
 * notes, long titles and notes without a folder. No folder is a space yet.
 * @example
 * const snapshot = createSpacesSnapshot();
 */
export function createSpacesSnapshot(): WorkspaceSnapshot {
  const base = createWorkflowSnapshot();
  const nodes: WorkspaceNode[] = [];
  function visit(seeds: readonly Seed[], parentId: string | null): void {
    seeds.forEach(([title, children], index) => {
      const id = `seed-${nodes.length}`;
      nodes.push({
        id,
        kind: children ? "folder" : "note",
        title,
        parentId,
        rank: (index + 1) * 1024,
        icon: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        pinnedAt: title === "Project outline" || title === "Birthday ideas" ? now + index : null,
      });
      if (children) visit(children, id);
    });
  }
  visit(TREE, null);
  const notes = nodes.filter((node) => node.kind === "note");
  return {
    ...base,
    nodes,
    documents: notes.map((note) => ({
      noteId: note.id,
      documentJson: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 1 },
            content: [{ type: "text", text: note.title }],
          },
          { type: "paragraph" },
        ],
      },
      markdown: `# ${note.title}`,
      revision: 1,
      wordCount: 3,
    })),
    activeNoteId: notes.find((note) => note.title === "Project outline")?.id ?? null,
    historyHeaders: [],
    references: [],
    tasks: [],
    annotations: [],
  };
}
