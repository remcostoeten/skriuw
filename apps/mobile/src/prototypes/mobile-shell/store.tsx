import { createContext, useContext, useState, type ReactNode } from "react";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { selectedDataset } from "../../shell/dataset-selection";
import {
  TODAY,
  nextId,
  nextOrder,
  seedWorkspace,
  type Entry,
  type Note,
  type Task,
  type Workspace,
} from "./data";

type Undo = { message: string; run: () => void };

type Store = {
  workspace: Workspace;
  undo: Undo | null;
  dismissUndo: () => void;
  createNote: (folderId: string | null, title?: string) => string;
  patchNote: (id: string, patch: Partial<Note>) => void;
  trashNote: (note: Note) => void;
  createTask: (title: string, due: DateKey | null) => void;
  patchTask: (id: string, patch: Partial<Task>) => void;
  removeTask: (task: Task) => void;
  patchEntry: (day: DateKey, patch: Partial<Entry>) => void;
};

const StoreContext = createContext<Store | null>(null);

export function StoreProvider({ children }: { children: ReactNode }) {
  const [workspace, setWorkspace] = useState(() => seedWorkspace(selectedDataset()));
  const [undo, setUndo] = useState<Undo | null>(null);

  function patchNote(id: string, patch: Partial<Note>) {
    setWorkspace((now) => ({
      ...now,
      notes: now.notes.map((note) => (note.id === id ? { ...note, ...patch } : note)),
    }));
  }

  function offerUndo(message: string, run: () => void) {
    setUndo({
      message,
      run: () => {
        run();
        setUndo(null);
      },
    });
  }

  const store: Store = {
    workspace,
    undo,
    dismissUndo: () => setUndo(null),
    createNote: (folderId, title = "") => {
      const id = nextId("note");
      const note: Note = {
        id,
        title,
        folderId,
        pinned: false,
        trashed: false,
        day: TODAY,
        order: nextOrder(),
        blocks: [{ id: nextId("block"), kind: "text", text: "" }],
        tags: [],
        people: [],
      };
      setWorkspace((now) => ({ ...now, notes: [note, ...now.notes] }));
      return id;
    },
    patchNote,
    trashNote: (note) => {
      patchNote(note.id, { trashed: true });
      offerUndo("Note moved to trash", () => patchNote(note.id, { trashed: false }));
    },
    createTask: (title, due) => {
      const task: Task = {
        id: nextId("task"),
        title,
        due,
        done: false,
        urgent: false,
        noteId: null,
      };
      setWorkspace((now) => ({ ...now, tasks: [...now.tasks, task] }));
    },
    patchTask: (id, patch) =>
      setWorkspace((now) => ({
        ...now,
        tasks: now.tasks.map((task) => (task.id === id ? { ...task, ...patch } : task)),
      })),
    removeTask: (task) => {
      setWorkspace((now) => ({ ...now, tasks: now.tasks.filter((other) => other.id !== task.id) }));
      offerUndo("Task deleted", () =>
        setWorkspace((now) => ({ ...now, tasks: [...now.tasks, task] })),
      );
    },
    patchEntry: (day, patch) =>
      setWorkspace((now) => ({
        ...now,
        journal: {
          ...now.journal,
          [day]: { ...(now.journal[day] ?? { mood: null, text: "" }), ...patch },
        },
      })),
  };

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore(): Store {
  const store = useContext(StoreContext);
  if (store === null) throw new Error("useStore was called outside StoreProvider");
  return store;
}
