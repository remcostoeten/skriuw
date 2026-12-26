import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import { ArrowDownIcon, ArrowUpIcon, CopyIcon, Trash2Icon } from "@/shared/icons/static";
import { type Command, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { Fragment, type RefObject, useCallback, useRef, useState } from "react";
import { deleteBlock, duplicateBlock, moveBlock } from "../blocks/commands";
import {
  type TableCommand,
  type TableCommandId,
  firstTableCellTextPosition,
  isTableCommandAvailable,
  tableCommands,
} from "../blocks/table-commands";
import { useT } from "@/shared/i18n/use-t";

// The table commands that open a new group in the menu.
const SEPARATED: ReadonlySet<TableCommandId> = new Set([
  "add-column-before",
  "toggle-header-row",
  "sort-ascending",
  "delete-table",
]);

export type BlockMenu = {
  position: number | null;
  triggerRef: RefObject<HTMLSpanElement | null>;
  open: (position: number, clientX: number, clientY: number) => void;
};

export function useBlockMenu(): BlockMenu {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [position, setPosition] = useState<number | null>(null);
  const open = useCallback((next: number, clientX: number, clientY: number) => {
    setPosition(next);
    triggerRef.current?.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX, clientY }),
    );
  }, []);
  return { position, triggerRef, open };
}

type Props = {
  menu: BlockMenu;
  getView: () => EditorView | null;
  onCopyReference: (position: number) => void;
};

export function BlockContextMenu({ menu, getView, onCopyReference }: Props) {
  const t = useT();
  const { position, triggerRef } = menu;
  const isTable = position !== null && getView()?.state.doc.nodeAt(position)?.type.name === "table";

  function runBlockCommand(build: (position: number) => Command): void {
    const view = getView();
    if (!view || position === null) return;
    build(position)(view.state, view.dispatch);
    view.focus();
  }

  function runTableCommand(entry: TableCommand): void {
    const view = getView();
    if (!view || position === null) return;
    if (!isTableCommandAvailable(view.state)) {
      const cellPosition = firstTableCellTextPosition(view.state, position);
      if (cellPosition === null) return;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPosition)));
    }
    entry.command(view.state, view.dispatch);
    view.focus();
  }

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <span ref={triggerRef} aria-hidden="true" className="fixed left-0 top-0 h-0 w-0" />
      </ContextMenuTrigger>
      <ContextMenuContent
        className="w-48"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          getView()?.focus();
        }}
      >
        {isTable ? (
          <>
            <ContextMenuSub>
              <ContextMenuSubTrigger>{t("editor.table")}</ContextMenuSubTrigger>
              <ContextMenuSubContent className="w-48">
                {tableCommands.map((entry) => (
                  <Fragment key={entry.id}>
                    {SEPARATED.has(entry.id) ? <ContextMenuSeparator /> : null}
                    <ContextMenuItem onSelect={() => runTableCommand(entry)}>
                      {entry.label}
                    </ContextMenuItem>
                  </Fragment>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
            <ContextMenuSeparator />
          </>
        ) : null}
        <ContextMenuItem
          className="gap-2"
          onSelect={() => {
            if (position !== null) onCopyReference(position);
          }}
        >
          <CopyIcon size={14} />
          {t("editor.copyBlockReference")}
        </ContextMenuItem>
        <ContextMenuItem className="gap-2" onSelect={() => runBlockCommand(duplicateBlock)}>
          <CopyIcon size={14} />
          {t("editor.duplicate")}
        </ContextMenuItem>
        <ContextMenuItem
          className="gap-2"
          onSelect={() => runBlockCommand((target) => moveBlock(target, -1))}
        >
          <ArrowUpIcon size={14} />
          {t("editor.moveUp")}
        </ContextMenuItem>
        <ContextMenuItem
          className="gap-2"
          onSelect={() => runBlockCommand((target) => moveBlock(target, 1))}
        >
          <ArrowDownIcon size={14} />
          {t("editor.moveDown")}
        </ContextMenuItem>
        <ContextMenuItem className="gap-2" onSelect={() => runBlockCommand(deleteBlock)}>
          <Trash2Icon size={14} />
          {t("editor.delete")}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}
