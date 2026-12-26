import type { NodePlacement, WorkspaceOperation } from "../contracts/workspace";
import {
  NOTE_PROPERTY_COLORS,
  type NotePropertyType,
  type PropertyIdFactory,
} from "../properties/types";
import { emptyNotePropertyValue } from "../properties/value";
import type { RendererState } from "../store/types";
import { defaultGroupColumn } from "./arrange";
import { foldOptionLabel, propertyColumnKey, type PropertyColumn } from "./columns";
import {
  databaseViewOperation,
  defaultDatabaseView,
  type DatabaseLayout,
  type DatabaseView,
} from "./config";
import { planRowNote, type CellPreset, type DatabaseWrite, type NoteDocument } from "./writes";

export type NewDatabaseRow = {
  noteId: string;
  title: string;
  document: NoteDocument;
  cells: readonly CellPreset[];
};

export type NewDatabase = {
  folderId: string;
  title: string;
  placement: NodePlacement;
  columns: readonly PropertyColumn[];
  layout: DatabaseLayout;
  groupBy: string | null;
  rows: readonly NewDatabaseRow[];
  at: number;
};

/**
 * @name declaredColumn
 * @description A database column described up front: a name, a type and, for
 * select types, its options in lane order.
 *
 * @example
 * declaredColumn("Status", "select", ["Backlog", "Doing", "Done"]);
 */
export function declaredColumn(
  name: string,
  type: NotePropertyType,
  labels: readonly string[] = [],
): PropertyColumn {
  const options =
    type === "select" || type === "multi-select"
      ? [...new Map(labels.map((label) => [foldOptionLabel(label), label.trim()])).entries()]
          .filter(([key]) => key.length > 0)
          .map(([key, label], index) => ({
            key,
            label,
            color: NOTE_PROPERTY_COLORS[index % NOTE_PROPERTY_COLORS.length]!,
          }))
      : [];
  return { key: propertyColumnKey(name), name: name.trim(), kind: "property", type, options };
}

/**
 * @name planDatabase
 * @description Every operation that creates a folder shown as a database: the
 * folder, its layout and its rows. Commit them as one batch so a refusal or a
 * rejection leaves nothing behind.
 *
 * @example
 * const write = planDatabase(state, database, createId);
 */
export function planDatabase(
  state: RendererState,
  database: NewDatabase,
  createId: PropertyIdFactory,
): DatabaseWrite {
  const { folderId, columns, at } = database;
  const view: DatabaseView = {
    ...defaultDatabaseView(folderId),
    layout: database.layout,
    groupBy:
      database.groupBy ??
      (database.layout === "board" ? (defaultGroupColumn(columns)?.key ?? null) : null),
    updatedAt: at,
  };
  let layout: WorkspaceOperation;
  try {
    layout = databaseViewOperation(state.settings, folderId, view);
  } catch (error) {
    return {
      status: "refused",
      message: error instanceof Error ? error.message : "That layout could not be saved.",
    };
  }
  const operations: WorkspaceOperation[] = [
    {
      type: "create_folder",
      id: folderId,
      title: database.title,
      placement: database.placement,
      at,
    },
    layout,
  ];
  for (const row of database.rows) {
    const presets = new Map<string, CellPreset>(
      columns.map((column) => [column.key, { column, input: emptyInput(column) }]),
    );
    for (const cell of row.cells) presets.set(cell.column.key, cell);
    const write = planRowNote(
      state,
      folderId,
      row.title,
      row.document,
      [...presets.values()],
      at,
      row.noteId,
      createId,
    );
    if (write.status === "refused") {
      return { status: "refused", message: `${row.title}: ${write.message}` };
    }
    operations.push(...write.operations);
  }
  if (database.rows.length > 0) {
    operations.push({ type: "set_active_note", noteId: state.activeNoteId });
  }
  return { status: "ready", operations };
}

function emptyInput(column: PropertyColumn): CellPreset["input"] {
  return column.type === "select" || column.type === "multi-select"
    ? { kind: "labels", labels: [] }
    : { kind: "value", value: emptyNotePropertyValue(column.type) };
}
