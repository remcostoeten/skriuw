import { shiftDay, todayKey, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { DatasetId } from "../../shell/dataset";
import { plural as formatPlural, singleLine } from "../../shell/format";
import { entryExcerpt } from "@skriuw/renderer-core/journal/on-this-day";
import { datasetSnapshot } from "../../shell/worst-case-workspace";
import type { MoodLevel } from "@skriuw/renderer-core/journal/moods";

export type BlockKind = "text" | "heading" | "check" | "checked";
export type Block = { id: string; kind: BlockKind; text: string };

export type Note = {
  id: string;
  title: string;
  folderId: string | null;
  pinned: boolean;
  trashed: boolean;
  day: DateKey;
  order: number;
  blocks: Block[];
  tags: string[];
  people: string[];
};

export type Folder = { id: string; title: string; parentId: string | null };

export type Task = {
  id: string;
  title: string;
  due: DateKey | null;
  done: boolean;
  urgent: boolean;
  noteId: string | null;
};

export type Entry = { mood: MoodLevel | null; text: string };

export type Workspace = {
  notes: Note[];
  folders: Folder[];
  tasks: Task[];
  journal: Record<DateKey, Entry>;
};

export type ReferenceKind = "tag" | "person";

let counter = 0;

export function nextId(prefix: string): string {
  counter += 1;
  return `${prefix}-${counter}`;
}

export function nextOrder(): number {
  counter += 1;
  return 1000 + counter;
}

export const TODAY = todayKey();

function parseBlock(line: string): Block {
  const id = nextId("block");
  if (line.startsWith("# ")) return { id, kind: "heading", text: line.slice(2) };
  if (line.startsWith("[x] ")) return { id, kind: "checked", text: line.slice(4) };
  if (line.startsWith("[ ] ")) return { id, kind: "check", text: line.slice(4) };
  return { id, kind: "text", text: line };
}

type NoteSeed = {
  title: string;
  folderId: string | null;
  day: number;
  body: string[];
  pinned?: boolean;
  trashed?: boolean;
  tags?: string[];
  people?: string[];
};

const NOTE_SEEDS: NoteSeed[] = [
  {
    title: "Sync conflict rules",
    folderId: "skriuw",
    day: 0,
    pinned: true,
    tags: ["design"],
    people: ["Anna de Vries"],
    body: [
      "Two devices editing the same paragraph keep both versions. The later one goes on top and the earlier one is folded under it.",
      "# Open points",
      "[x] Decide what a rename against a delete does",
      "[ ] Ask Anna about attachments over 20 MB",
      "[ ] Write the restart test",
    ],
  },
  {
    title: "Call with the bank",
    folderId: null,
    day: 0,
    tags: ["home"],
    people: ["Joris Bakker"],
    body: [
      "Fixed rate runs until March 2028. Joris sends the new offer this week.",
      "Ask whether the repayment without penalty is per calendar year.",
    ],
  },
  {
    title: "Release checklist",
    folderId: "skriuw",
    day: -1,
    pinned: true,
    tags: ["work"],
    body: [
      "[x] Changelog entry",
      "[x] Version bump",
      "[ ] Store screenshots for both themes",
      "[ ] Smoke test on the Pixel 6a",
    ],
  },
  {
    title: "Groceries",
    folderId: "home",
    day: -1,
    tags: ["home"],
    body: ["[ ] Oat milk", "[ ] Leeks, two", "[x] Coffee beans", "[ ] Dishwasher tablets"],
  },
  {
    title: "Bike route to Stavoren",
    folderId: "travel",
    day: -2,
    tags: ["travel"],
    body: [
      "64 km along the dike from Harlingen. Ferry to Enkhuizen only runs on weekends after October.",
      "Lunch in Workum, the bakery on the square closes at two.",
    ],
  },
  {
    title: "Lisbon, four days",
    folderId: "travel",
    day: -4,
    tags: ["travel"],
    people: ["Anna de Vries"],
    body: [
      "Flight lands 13:40. Apartment in Graça, key box code comes by message.",
      "# Want to see",
      "[ ] Gulbenkian garden",
      "[ ] Tile museum before ten",
    ],
  },
  {
    title: "The Timeless Way of Building",
    folderId: "reading",
    day: -5,
    tags: ["reading", "design"],
    body: [
      "Alexander describes a pattern as a relation between a context, a problem and a configuration.",
      "Page 247: a window place is needed because a person wants to sit down and also wants the light.",
    ],
  },
  {
    title: "Kitchen measurements",
    folderId: "home",
    day: -6,
    tags: ["home"],
    body: ["Wall to window 214 cm. Counter depth 62 cm. Socket sits 110 cm above the floor."],
  },
  {
    title: "Interview notes, Mirte",
    folderId: "skriuw",
    day: -7,
    tags: ["work"],
    people: ["Mirte Hoekstra"],
    body: [
      "Uses the phone to write things down and the laptop to sort them. Rarely opens the tree on the phone.",
      "Wants yesterday's notes back within two taps.",
    ],
  },
  {
    title: "Bread, 72 percent",
    folderId: "home",
    day: -9,
    body: ["500 g flour, 360 g water, 100 g starter, 10 g salt. Cold proof for fourteen hours."],
  },
  {
    title: "Rust borrow notes",
    folderId: "reading",
    day: -12,
    tags: ["reading", "work"],
    body: ["A mutable borrow ends at its last use, so the order of statements matters."],
  },
  {
    title: "Old packing list",
    folderId: "travel",
    day: -20,
    trashed: true,
    body: ["Charger, rain jacket, book."],
  },
];

function blocksOf(markdown: string): Block[] {
  const lines = markdown.split("\n").filter((line) => line.length > 0);
  return (lines.length === 0 ? [""] : lines).map(parseBlock);
}

function isMood(value: string | null): value is MoodLevel {
  return value !== null && ["great", "good", "neutral", "low", "rough"].includes(value);
}

export function seedWorkspace(dataset: DatasetId): Workspace {
  return dataset === "demo" ? demoSeed() : fromSnapshot(dataset);
}

function fromSnapshot(dataset: DatasetId): Workspace {
  const snapshot = datasetSnapshot(dataset);
  const markdown = new Map(snapshot.documents.map((item) => [item.noteId, item.markdown]));
  const tagNames = new Map(snapshot.tags.map((tag) => [tag.id, tag.name]));
  const personNames = new Map(snapshot.people.map((person) => [person.id, person.name]));
  const targets = new Map(snapshot.references.map((item) => [item.noteId, item.targets]));
  const journal: Record<DateKey, Entry> = {};
  for (const property of snapshot.properties ?? []) {
    if (property.value.type !== "date") continue;
    const mood = snapshot.properties?.find(
      (item) => item.noteId === property.noteId && item.value.type === "select",
    )?.value;
    const value = mood?.type === "select" ? mood.value : null;
    journal[property.value.value] = {
      mood: isMood(value) ? value : null,
      text: entryExcerpt(markdown.get(property.noteId) ?? ""),
    };
  }
  const entryIds = new Set((snapshot.properties ?? []).map((property) => property.noteId));
  return {
    notes: snapshot.nodes
      .filter((node) => node.kind === "note" && !entryIds.has(node.id))
      .map((node, index): Note => {
        const refs = targets.get(node.id) ?? [];
        function names(kind: string, from: Map<string, string>) {
          return [
            ...new Set(
              refs.flatMap((ref) => (ref.kind === kind ? [from.get(ref.targetId) ?? ""] : [])),
            ),
          ];
        }
        return {
          id: node.id,
          title: node.title,
          folderId: node.parentId,
          pinned: node.pinnedAt !== null,
          trashed: node.deletedAt !== null,
          day: shiftDay(TODAY, -Math.floor(index / 6)),
          order: 5000 - index,
          blocks: blocksOf((markdown.get(node.id) ?? "").slice(`# ${node.title}`.length)),
          tags: names("tag", tagNames),
          people: names("person", personNames),
        };
      }),
    folders: snapshot.nodes
      .filter(
        (node) => node.kind === "folder" && node.deletedAt === null && node.id !== "journal-root",
      )
      .map((node) => ({ id: node.id, title: node.title, parentId: node.parentId })),
    tasks: (snapshot.tasks ?? []).map((task) => ({
      id: task.id,
      title: task.title,
      due: task.dueDate,
      done: task.status === "done",
      urgent: task.priority === "urgent",
      noteId: task.source?.noteId ?? null,
    })),
    journal,
  };
}

function demoSeed(): Workspace {
  const notes = NOTE_SEEDS.map((seed, index): Note => ({
    id: nextId("note"),
    title: seed.title,
    folderId: seed.folderId,
    pinned: seed.pinned ?? false,
    trashed: seed.trashed ?? false,
    day: shiftDay(TODAY, seed.day),
    order: 500 - index,
    blocks: seed.body.map(parseBlock),
    tags: seed.tags ?? [],
    people: seed.people ?? [],
  }));
  function task(title: string, due: number | null, extra: Partial<Task> = {}): Task {
    return {
      id: nextId("task"),
      title,
      due: due === null ? null : shiftDay(TODAY, due),
      done: false,
      urgent: false,
      noteId: null,
      ...extra,
    };
  }
  return {
    notes,
    folders: [
      { id: "skriuw", title: "Skriuw", parentId: null },
      { id: "home", title: "Home", parentId: null },
      { id: "travel", title: "Travel", parentId: null },
      { id: "reading", title: "Reading", parentId: "home" },
    ],
    tasks: [
      task("Send the signed offer back", -2, { urgent: true, noteId: notes[1]?.id ?? null }),
      task("Write the restart test", 0, { noteId: notes[0]?.id ?? null }),
      task("Pick up the parcel before six", 0),
      task("Review Mirte's notes", 0, { done: true }),
      task("Store screenshots", 1, { noteId: notes[2]?.id ?? null }),
      task("Book the ferry", 3, { noteId: notes[4]?.id ?? null }),
      task("Call the dentist", 4),
      task("Sort the photo backup", null),
    ],
    journal: {
      [TODAY]: { mood: "good", text: "Slept well. Walked to the office along the canal." },
      [shiftDay(TODAY, -1)]: {
        mood: "great",
        text: "Release went out before lunch. Cooked with Anna.",
      },
      [shiftDay(TODAY, -2)]: {
        mood: "neutral",
        text: "Rode 40 km, strong headwind on the way back.",
      },
      [shiftDay(TODAY, -4)]: { mood: "low", text: "Long day of calls, little written." },
      [shiftDay(TODAY, -5)]: { mood: "good", text: "Finished two chapters in the afternoon." },
      [shiftDay(TODAY, -8)]: { mood: "rough", text: "Head cold. In bed by nine." },
    },
  };
}

export function liveNotes(workspace: Workspace): Note[] {
  return workspace.notes.filter((note) => !note.trashed).sort((a, b) => b.order - a.order);
}

export function excerpt(note: Note): string {
  const text = note.blocks
    .map((block) => block.text)
    .filter((line) => line.length > 0)
    .join(" ");
  return text.length === 0 ? "Empty note" : singleLine(text);
}

export function taskTitle(task: Task): string {
  const title = singleLine(task.title).trim();
  return title.length === 0 ? "Untitled task" : title;
}

export function countNotesInside(workspace: Workspace, folderId: string): number {
  const inside = new Set([folderId]);
  for (let before = 0; before !== inside.size;) {
    before = inside.size;
    for (const folder of workspace.folders) {
      if (folder.parentId !== null && inside.has(folder.parentId)) inside.add(folder.id);
    }
  }
  return liveNotes(workspace).filter((note) => note.folderId !== null && inside.has(note.folderId))
    .length;
}

export function noteTitle(note: Note): string {
  const title = singleLine(note.title).trim();
  return title.length === 0 ? "Untitled" : title;
}

export function dayLabel(day: DateKey): string {
  if (day === TODAY) return "Today";
  if (day === shiftDay(TODAY, -1)) return "Yesterday";
  if (day === shiftDay(TODAY, 1)) return "Tomorrow";
  const [year = 0, month = 1, date = 1] = day.split("-").map(Number);
  const thisYear = new Date().getFullYear();
  return new Date(year, month - 1, date).toLocaleDateString("en-GB", {
    weekday: year === thisYear ? "short" : undefined,
    day: "numeric",
    month: "short",
    year: year === thisYear ? undefined : "numeric",
  });
}

export function plural(count: number, noun: string): string {
  return formatPlural(count, noun);
}

export type TaskGroup = { label: string; tasks: Task[] };

export function taskGroups(tasks: Task[]): TaskGroup[] {
  const open = tasks.filter((task) => !task.done);
  return [
    { label: "Overdue", tasks: open.filter((task) => task.due !== null && task.due < TODAY) },
    { label: "Today", tasks: open.filter((task) => task.due === TODAY) },
    {
      label: "Upcoming",
      tasks: open
        .filter((task) => task.due !== null && task.due > TODAY)
        .sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "")),
    },
    { label: "No date", tasks: open.filter((task) => task.due === null) },
    { label: "Done", tasks: tasks.filter((task) => task.done) },
  ].filter((group) => group.tasks.length > 0);
}

export function tasksForDay(tasks: Task[], day: DateKey): Task[] {
  const due = tasks.filter((task) => task.due === day);
  const carried =
    day === TODAY
      ? tasks.filter((task) => !task.done && task.due !== null && task.due < TODAY)
      : [];
  return [...carried, ...due];
}

export type SearchHits = { notes: Note[]; tasks: Task[]; days: DateKey[] };

export function searchWorkspace(workspace: Workspace, query: string): SearchHits {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return { notes: [], tasks: [], days: [] };
  return {
    notes: liveNotes(workspace).filter((note) =>
      `${note.title} ${excerpt(note)} ${note.tags.join(" ")} ${note.people.join(" ")}`
        .toLowerCase()
        .includes(needle),
    ),
    tasks: workspace.tasks.filter((task) => task.title.toLowerCase().includes(needle)),
    days: Object.keys(workspace.journal)
      .filter((day) => workspace.journal[day]?.text.toLowerCase().includes(needle))
      .sort()
      .reverse(),
  };
}

export function references(workspace: Workspace, kind: ReferenceKind): [string, Note[]][] {
  const groups = new Map<string, Note[]>();
  for (const note of liveNotes(workspace)) {
    for (const name of kind === "tag" ? note.tags : note.people) {
      groups.set(name, [...(groups.get(name) ?? []), note]);
    }
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
}
