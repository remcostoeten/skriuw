import {
  addColumnAfter as addColumnAfterCommand,
  addColumnBefore as addColumnBeforeCommand,
  addRowAfter as addRowAfterCommand,
  addRowBefore as addRowBeforeCommand,
  deleteColumn as deleteColumnCommand,
  deleteRow as deleteRowCommand,
  deleteTable as deleteTableCommand,
  isInTable,
  toggleHeaderRow as toggleHeaderRowCommand,
} from "prosemirror-tables";
import type { Command, EditorState } from "prosemirror-state";
import { sortTableByColumn } from "./table-sort";
import { t } from "@/shared/i18n/translate";

export type TableCommandId =
  | "add-row-before"
  | "add-row-after"
  | "delete-row"
  | "add-column-before"
  | "add-column-after"
  | "delete-column"
  | "toggle-header-row"
  | "sort-ascending"
  | "sort-descending"
  | "delete-table";

export type TableCommand = {
  id: TableCommandId;
  label: string;
  command: Command;
};

function safeTableCommand(command: Command): Command {
  return (state, dispatch, view) => {
    if (!isTableCommandAvailable(state)) return false;
    return command(state, dispatch, view);
  };
}

export function isTableCommandAvailable(state: EditorState): boolean {
  return isInTable(state);
}

export function firstTableCellTextPosition(
  state: EditorState,
  tablePosition: number,
): number | null {
  if (tablePosition < 0 || tablePosition > state.doc.content.size) return null;
  const $table = state.doc.resolve(tablePosition);
  const table = $table.depth === 0 ? $table.nodeAfter : null;
  if (table?.type.spec.tableRole !== "table") return null;
  let textPosition: number | null = null;
  table.descendants((node, position) => {
    if (textPosition !== null) return false;
    if (!node.isTextblock) return true;
    const tableContentStart = tablePosition + 1;
    const textblockContentStart = position + 1;
    textPosition = tableContentStart + textblockContentStart;
    return false;
  });
  return textPosition;
}

export const addRowBefore = safeTableCommand(addRowBeforeCommand);
export const addRowAfter = safeTableCommand(addRowAfterCommand);
export const deleteRow = safeTableCommand(deleteRowCommand);
export const addColumnBefore = safeTableCommand(addColumnBeforeCommand);
export const addColumnAfter = safeTableCommand(addColumnAfterCommand);
export const deleteColumn = safeTableCommand(deleteColumnCommand);
export const toggleHeaderRow = safeTableCommand(toggleHeaderRowCommand);
export const deleteTable = safeTableCommand(deleteTableCommand);

export const tableCommands: readonly TableCommand[] = [
  {
    id: "add-row-before",
    get label() {
      return t("editor.addRowAbove");
    },
    command: addRowBefore,
  },
  {
    id: "add-row-after",
    get label() {
      return t("editor.addRowBelow");
    },
    command: addRowAfter,
  },
  {
    id: "delete-row",
    get label() {
      return t("editor.deleteRow");
    },
    command: deleteRow,
  },
  {
    id: "add-column-before",
    get label() {
      return t("editor.addColumnLeft");
    },
    command: addColumnBefore,
  },
  {
    id: "add-column-after",
    get label() {
      return t("editor.addColumnRight");
    },
    command: addColumnAfter,
  },
  {
    id: "delete-column",
    get label() {
      return t("editor.deleteColumn");
    },
    command: deleteColumn,
  },
  {
    id: "toggle-header-row",
    get label() {
      return t("editor.toggleHeaderRow");
    },
    command: toggleHeaderRow,
  },
  {
    id: "sort-ascending",
    get label() {
      return t("editor.sortAscending");
    },
    command: sortTableByColumn("ascending"),
  },
  {
    id: "sort-descending",
    get label() {
      return t("editor.sortDescending");
    },
    command: sortTableByColumn("descending"),
  },
  {
    id: "delete-table",
    get label() {
      return t("editor.deleteTable");
    },
    command: deleteTable,
  },
];

export function isTableCommandEnabled(state: EditorState, command: TableCommand): boolean {
  return command.command(state);
}
