import type { Node as ProseMirrorNode } from "prosemirror-model";
import { type Command, TextSelection } from "prosemirror-state";
import { TableMap, isInTable, selectedRect } from "prosemirror-tables";

export type SortDirection = "ascending" | "descending";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

const GROUPED_NUMBER = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/;
const PLAIN_NUMBER = /^-?\d+([.,]\d+)?$/;

function sortNumber(text: string): number | null {
  const cleaned = text.replace(/[\s€$£%]/g, "");
  if (GROUPED_NUMBER.test(cleaned)) return Number(cleaned.replace(/,/g, ""));
  if (PLAIN_NUMBER.test(cleaned)) return Number(cleaned.replace(",", "."));
  return null;
}

/** Numbers sort by value ahead of text; empty cells stay last in both directions. */
function compareCells(left: string, right: string, direction: SortDirection): number {
  if (left === "" || right === "") return Number(left === "") - Number(right === "");
  const sign = direction === "ascending" ? 1 : -1;
  const leftNumber = sortNumber(left);
  const rightNumber = sortNumber(right);
  if (leftNumber !== null && rightNumber !== null) return sign * (leftNumber - rightNumber);
  if (leftNumber !== null) return -sign;
  if (rightNumber !== null) return sign;
  return sign * collator.compare(left, right);
}

function isHeaderRow(row: ProseMirrorNode): boolean {
  let header = row.childCount > 0;
  row.forEach((cell) => {
    if (cell.type.spec.tableRole !== "header_cell") header = false;
  });
  return header;
}

function spansRows(table: ProseMirrorNode): boolean {
  let spans = false;
  table.forEach((row) => {
    row.forEach((cell) => {
      if (Number(cell.attrs.rowspan) > 1) spans = true;
    });
  });
  return spans;
}

/**
 * @name sortTableByColumn
 * @description Reorders a table's body rows by the column holding the caret.
 * Header rows stay on top, and the result is an ordinary Markdown table.
 * Tables with cells spanning rows are left alone.
 *
 * @example
 * sortTableByColumn("ascending")(view.state, view.dispatch);
 */
export function sortTableByColumn(direction: SortDirection): Command {
  return (state, dispatch) => {
    if (!isInTable(state)) return false;
    const { table, tableStart, map, left: column, top } = selectedRect(state);
    if (spansRows(table)) return false;
    const rows: { row: ProseMirrorNode; index: number }[] = [];
    table.forEach((row, _offset, index) => rows.push({ row, index }));
    // Markdown always reads the first row as the header, marked or not.
    let headers = 1;
    while (headers < rows.length && isHeaderRow(table.child(headers))) headers += 1;
    if (rows.length - headers < 2) return false;
    if (!dispatch) return true;
    function cellText(index: number): string {
      const position = map.map[index * map.width + column];
      return position === undefined ? "" : (table.nodeAt(position)?.textContent.trim() ?? "");
    }
    const sorted = [
      ...rows.slice(0, headers),
      ...rows
        .slice(headers)
        .sort((first, second) =>
          compareCells(cellText(first.index), cellText(second.index), direction),
        ),
    ];
    const tr = state.tr.replaceWith(
      tableStart,
      tableStart + table.content.size,
      sorted.map(({ row }) => row),
    );
    const sortedTable = tr.doc.nodeAt(tableStart - 1);
    const caretRow = sorted.findIndex(({ index }) => index === top);
    if (sortedTable && caretRow >= 0) {
      const cell = TableMap.get(sortedTable).positionAt(caretRow, column, sortedTable);
      tr.setSelection(TextSelection.near(tr.doc.resolve(tableStart + cell + 1)));
    }
    dispatch(tr.scrollIntoView());
    return true;
  };
}
