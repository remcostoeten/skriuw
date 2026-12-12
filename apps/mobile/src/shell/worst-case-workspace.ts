import {
  JOURNAL_DATE_PROPERTY_ID,
  JOURNAL_MOOD_PROPERTY_ID,
  JOURNAL_ROOT_ID,
  JOURNAL_ROOT_TITLE,
} from "@skriuw/renderer-core/journal/constants";
import { dateKeyOf, shiftDay } from "@skriuw/renderer-core/journal/dates";
import type {
  NoteProperty,
  WorkspaceDocument,
  WorkspaceNode,
  WorkspaceSnapshot,
  WorkspaceTask,
} from "@skriuw/renderer-core/contracts/workspace";
import type { DatasetId } from "./dataset";
import { demoSnapshot } from "./demo-workspace";

const BASE_TIME = Date.UTC(2026, 8, 1);
const MAX_TITLE_LENGTH = 512;

const URL_TITLE =
  "https://example.com/workspaces/northwind/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comments&filter=unresolved";
const EMAIL = "bartholomew.fitzgerald@northwind-industries-holdings.example.com";
const CAMERA_FILE = "IMG_20260914_183022_HDR_portrait_edited_edited.HEIC";
const LONG_TITLE =
  "Meeting notes from the quarterly planning session with the Leeuwarden and Groningen teams about moving the customer archive, including the open questions from legal";
const LIMIT_TITLE = `${LONG_TITLE}. `.repeat(6).slice(0, MAX_TITLE_LENGTH).trimEnd();
const PASTED = `${"The archive holds eleven years of invoices and nobody agrees which of them have to be kept. ".repeat(22)}${URL_TITLE}`;

type Seed = {
  id: string;
  title: string;
  kind?: WorkspaceNode["kind"];
  parentId?: string | null;
  pinned?: boolean;
  deleted?: boolean;
  lines?: string[];
};

const FILE_SEEDS: readonly Seed[] = [
  { id: "w-url", title: URL_TITLE, pinned: true, lines: [URL_TITLE, EMAIL] },
  { id: "w-long", title: LONG_TITLE, pinned: true, lines: [PASTED] },
  { id: "w-j", title: "J", pinned: true },
  { id: "w-limit", title: LIMIT_TITLE, lines: ["Saved from a web page title."] },
  { id: "w-german", title: "Benachrichtigungseinstellungen", lines: ["Größe ändern"] },
  { id: "w-vietnamese", title: "Đặng Thị Ngọc Hân", lines: ["Gặp lúc mười giờ"] },
  { id: "w-arabic", title: "نور الهدى عبد الرحمن", lines: ["ملاحظات الاجتماع يوم الثلاثاء"] },
  { id: "w-cjk", title: "王秀英", lines: ["会议记录"] },
  { id: "w-emoji", title: "👩🏽‍💻 Priya", lines: ["🦊"] },
  { id: "w-html", title: "<script>alert(1)</script> &amp; **bold**", lines: ["<b>raw</b> &amp;"] },
  { id: "w-newline", title: "Line one\nLine two", lines: ["Pasted with its line break"] },
  { id: "w-camera", title: CAMERA_FILE },
  { id: "w-untitled-a", title: "Untitled" },
  { id: "w-untitled-b", title: "Untitled" },
];

const DEPTH = 12;

const FOLDER_SEEDS: readonly Seed[] = Array.from({ length: DEPTH }, (_, level) => ({
  id: `w-folder-${level}`,
  kind: "folder" as const,
  parentId: level === 0 ? null : `w-folder-${level - 1}`,
  title: level === 0 ? `Archive of ${LONG_TITLE}` : `Level ${level + 1} of the customer archive`,
}));

const DEEP_SEEDS: readonly Seed[] = [
  { id: "w-deep", parentId: `w-folder-${DEPTH - 1}`, title: "Deepest note in the archive" },
  { id: "w-folder-empty", kind: "folder", title: "Empty folder" },
];

const TRASH_SEEDS: readonly Seed[] = [
  { id: "w-trash-url", title: URL_TITLE, deleted: true },
  { id: "w-trash-long", title: LIMIT_TITLE, deleted: true },
  { id: "w-trash-note", title: "J", deleted: true },
  { id: "w-trash-folder", kind: "folder", title: "Folder with one note", deleted: true },
  { id: "w-trash-child", parentId: "w-trash-folder", title: "Child", deleted: true },
];

function nodeOf(seed: Seed, index: number): WorkspaceNode {
  return {
    id: seed.id,
    kind: seed.kind ?? "note",
    parentId: seed.parentId ?? null,
    rank: (index + 1) * 1024,
    title: seed.title,
    icon: null,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    deletedAt: seed.deleted ? BASE_TIME : null,
    pinnedAt: seed.pinned ? BASE_TIME + index : null,
  };
}

function documentOf(seed: Seed): WorkspaceDocument {
  const lines = seed.lines ?? [];
  return {
    noteId: seed.id,
    documentJson: {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: seed.title }] },
        ...(lines.length === 0 ? [""] : lines).map((text) =>
          text.length > 0
            ? { type: "paragraph", content: [{ type: "text", text }] }
            : { type: "paragraph" },
        ),
      ],
    },
    markdown: `# ${seed.title}\n\n${lines.join("\n\n")}\n`,
    revision: 1,
    wordCount: lines.join(" ").split(/\s+/).filter(Boolean).length,
  };
}

const TAG_NAMES = [
  "customer-feedback-from-enterprise-onboarding",
  "design",
  "Benachrichtigungseinstellungen",
  "q3",
  "needs-review",
  "العمل",
  "王",
  "x",
  "<b>bold</b>",
  "frontend",
  "legal",
  "unused",
];

const PEOPLE_NAMES = [
  "Aleksandra Wiśniewska-Kowalczyk",
  "Christopher Alexander Montgomery III",
  EMAIL,
  "Jo",
  "J",
  "Đặng Thị Ngọc Hân",
  "نور الهدى عبد الرحمن",
  "王秀英",
  "🦊 Fox",
  "  Sam   Lee ",
  "Seán O'Brien-Ó Súilleabháin",
];

function tagRecords(names: readonly string[]): WorkspaceSnapshot["tags"] {
  return names.map((name, index) => ({
    id: `w-tag-${index}`,
    name,
    color: null,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    createdIn: null,
  }));
}

function peopleRecords(names: readonly string[]): WorkspaceSnapshot["people"] {
  return names.map((name, index) => ({
    id: `w-person-${index}`,
    name,
    initials: null,
    color: null,
    note: null,
    createdAt: BASE_TIME,
    updatedAt: BASE_TIME,
    createdIn: null,
  }));
}

function taskOf(index: number, title: string, extra: Partial<WorkspaceTask>): WorkspaceTask {
  return {
    id: `w-task-${index}`,
    title,
    status: "todo",
    priority: "medium",
    dueDate: null,
    description: "",
    tagIds: [],
    assigneeIds: [],
    source: null,
    detachedAt: null,
    createdAt: BASE_TIME + index,
    updatedAt: Date.now(),
    ...extra,
  };
}

function worstTasks(today: string): WorkspaceTask[] {
  const allTags = TAG_NAMES.map((_, index) => `w-tag-${index}`);
  function linked(noteId: string) {
    return { noteId, blockId: `block-${noteId}` };
  }
  const seeds: [string, Partial<WorkspaceTask>][] = [
    [
      LIMIT_TITLE,
      {
        dueDate: shiftDay(today, -1284),
        priority: "urgent",
        status: "in_progress",
        tagIds: allTags,
        source: linked("w-long"),
      },
    ],
    [URL_TITLE, { dueDate: shiftDay(today, -1), priority: "high", source: linked("w-url") }],
    ["", { dueDate: today, source: linked("w-j") }],
    [EMAIL, { dueDate: today, tagIds: ["w-tag-2"], source: linked("w-german") }],
    ["نور الهدى عبد الرحمن", { dueDate: today, source: linked("w-arabic") }],
    ["Line one\nLine two", { dueDate: shiftDay(today, 1), source: linked("w-newline") }],
    ["J", { dueDate: shiftDay(today, 400) }],
    ["Orphaned from a deleted note", { source: linked("w-trash-note") }],
    ["Detached from its note", { detachedAt: BASE_TIME }],
    ["<script>alert(1)</script>", { dueDate: "1970-01-01" }],
    ...Array.from({ length: 4 }, (_, index): [string, Partial<WorkspaceTask>] => [
      `${CAMERA_FILE} ${index + 1}`,
      { status: "done", dueDate: shiftDay(today, -5 - index) },
    ]),
  ];
  return seeds.map(([title, extra], index) => taskOf(index, title, extra));
}

type JournalSeed = { offset: number; mood: string | null; text: string };

const JOURNAL_SEEDS: readonly JournalSeed[] = [
  { offset: 0, mood: "rough", text: PASTED },
  { offset: -1, mood: "great", text: URL_TITLE },
  { offset: -7, mood: null, text: "王秀英 نور الهدى" },
  { offset: -30, mood: "low", text: "J" },
  { offset: -365, mood: "good", text: PASTED },
];

type JournalParts = {
  nodes: WorkspaceNode[];
  documents: WorkspaceDocument[];
  properties: NoteProperty[];
};

function journalOf(today: string, seeds: readonly JournalSeed[]): JournalParts {
  const entries = seeds.map((entry, index) => ({
    seed: {
      id: `w-journal-${index}`,
      parentId: JOURNAL_ROOT_ID,
      title: shiftDay(today, entry.offset),
      lines: [entry.text],
    } satisfies Seed,
    entry,
  }));
  return {
    nodes: [
      nodeOf({ id: JOURNAL_ROOT_ID, kind: "folder", title: JOURNAL_ROOT_TITLE }, 5000),
      ...entries.map(({ seed }, index) => nodeOf(seed, 5001 + index)),
    ],
    documents: entries.map(({ seed }) => documentOf(seed)),
    properties: entries.flatMap(({ seed, entry }): NoteProperty[] => [
      {
        noteId: seed.id,
        id: JOURNAL_DATE_PROPERTY_ID,
        name: "Date",
        value: { valueVersion: 1, type: "date", value: seed.title },
        options: [],
        position: 0,
      },
      {
        noteId: seed.id,
        id: JOURNAL_MOOD_PROPERTY_ID,
        name: "Mood",
        value: { valueVersion: 1, type: "select", value: entry.mood },
        options: [],
        position: 1,
      },
    ]),
  };
}

function workspaceOf(
  seeds: readonly Seed[],
  activeNoteId: string | null,
  rest: Partial<WorkspaceSnapshot>,
): WorkspaceSnapshot {
  return {
    ...demoSnapshot(),
    activeNoteId,
    nodes: seeds.map(nodeOf),
    documents: seeds.filter((seed) => seed.kind !== "folder").map(documentOf),
    tags: [],
    people: [],
    tasks: [],
    references: [],
    ...rest,
  };
}

function worstSnapshot(): WorkspaceSnapshot {
  const today = dateKeyOf(new Date());
  const journal = journalOf(today, JOURNAL_SEEDS);
  const base = workspaceOf(
    [...FILE_SEEDS, ...FOLDER_SEEDS, ...DEEP_SEEDS, ...TRASH_SEEDS],
    "w-long",
    {
      tags: tagRecords(TAG_NAMES),
      people: peopleRecords(PEOPLE_NAMES),
      tasks: worstTasks(today),
      references: FILE_SEEDS.map((seed, index) => ({
        noteId: seed.id,
        targets: [
          { kind: "tag" as const, targetId: "w-tag-0" },
          { kind: "tag" as const, targetId: `w-tag-${index % (TAG_NAMES.length - 1)}` },
          { kind: "person" as const, targetId: `w-person-${index % PEOPLE_NAMES.length}` },
        ],
      })),
    },
  );
  return {
    ...base,
    nodes: [...base.nodes, ...journal.nodes],
    documents: [...base.documents, ...journal.documents],
    properties: journal.properties,
    settings: {
      ...base.settings,
      savedSearches: [URL_TITLE, "#customer-feedback-from-enterprise-onboarding", "J"],
    },
  };
}

function oneSnapshot(): WorkspaceSnapshot {
  const today = dateKeyOf(new Date());
  const journal = journalOf(today, [{ offset: 0, mood: "good", text: "One line." }]);
  const base = workspaceOf(
    [
      { id: "w-only", title: "Only note", lines: ["One line."] },
      { id: "w-only-trash", title: "Only deleted note", deleted: true },
    ],
    "w-only",
    {
      tags: tagRecords(["only"]),
      people: peopleRecords(["J"]),
      tasks: [
        taskOf(0, "Only task", {
          dueDate: shiftDay(today, -1),
          source: { noteId: "w-only", blockId: "block-only" },
        }),
      ],
      references: [
        {
          noteId: "w-only",
          targets: [
            { kind: "tag", targetId: "w-tag-0" },
            { kind: "person", targetId: "w-person-0" },
          ],
        },
      ],
    },
  );
  return {
    ...base,
    nodes: [...base.nodes, ...journal.nodes],
    documents: [...base.documents, ...journal.documents],
    properties: journal.properties,
  };
}

const HUGE_COUNT = 1284;

function hugeSnapshot(): WorkspaceSnapshot {
  const today = dateKeyOf(new Date());
  const indices = Array.from({ length: HUGE_COUNT }, (_, index) => index);
  const seeds = indices.flatMap((index): Seed[] => [
    { id: `h-note-${index}`, title: `Customer call ${index + 1}`, lines: ["Follow up by phone."] },
    { id: `h-trash-${index}`, title: `Old call ${index + 1}`, deleted: true },
  ]);
  return workspaceOf(seeds, "h-note-0", {
    tags: tagRecords(indices.map((index) => `account-${index + 1}`)),
    people: peopleRecords(indices.map((index) => `Contact ${index + 1}`)),
    tasks: indices.map((index) =>
      taskOf(index, `Call back customer ${index + 1}`, {
        dueDate: shiftDay(today, (index % 60) - 20),
        source: { noteId: `h-note-${index}`, blockId: `block-${index}` },
      }),
    ),
    references: indices.map((index) => ({
      noteId: `h-note-${index}`,
      targets: [
        { kind: "tag" as const, targetId: "w-tag-0" },
        { kind: "person" as const, targetId: `w-person-${index}` },
      ],
    })),
  });
}

export function datasetSnapshot(dataset: DatasetId): WorkspaceSnapshot {
  switch (dataset) {
    case "demo":
      return demoSnapshot();
    case "worst":
      return worstSnapshot();
    case "empty":
      return workspaceOf([], null, {});
    case "one":
      return oneSnapshot();
    case "huge":
      return hugeSnapshot();
  }
}
