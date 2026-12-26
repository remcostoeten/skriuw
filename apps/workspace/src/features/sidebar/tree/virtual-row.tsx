import { useT } from "@/shared/i18n/use-t";
import { memo, useMemo } from "react";
import { visualTreeIndent } from "@skriuw/renderer-core/store/tree";
import {
  INBOX_ROW_ID,
  activeSpaceId,
  hiddenNoteCount,
  moreRowFolderId,
  rowDepth,
} from "@skriuw/renderer-core/store/tree-view";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { InboxIcon } from "@/shared/icons/static";
import { toggleInbox, toggleLongFolder } from "../spaces/operations";
import { focusTreeItem } from "./focus";
import { maximumTreeIndent, type TreeMetrics } from "./metrics";

type Props = {
  store: RendererStore;
  id: string;
  metrics: TreeMetrics;
  top: number;
  tabIndex: 0 | -1;
  moving?: boolean;
};

/** Opens or closes the inbox, or a long folder's remaining notes. */
export function activateVirtualRow(store: RendererStore, id: string): void {
  if (id === INBOX_ROW_ID) {
    toggleInbox(store);
  } else {
    toggleLongFolder(store, id);
  }
}

function looseNoteCount(state: RendererState): number {
  return (state.childrenByParent.get(activeSpaceId(state)) ?? []).filter(
    (id) => state.nodes.get(id)?.kind === "note",
  ).length;
}

function selectInboxOpen(state: RendererState): boolean {
  return state.treeView?.inboxOpen === true;
}

export const VirtualRow = memo(function VirtualRow({ store, id, metrics, top, tabIndex }: Props) {
  const t = useT();
  const folderId = moreRowFolderId(id);
  const isInbox = folderId === null;
  const selectCount = useMemo(
    () => (state: RendererState) =>
      folderId === null ? looseNoteCount(state) : hiddenNoteCount(state, folderId),
    [folderId],
  );
  const selectDepth = useMemo(() => (state: RendererState) => rowDepth(state, id), [id]);
  const selectFocus = useMemo(
    () => (state: RendererState) =>
      state.focusedNodeId === id ? "here" : state.focusedNodeId === null ? "unset" : "elsewhere",
    [id],
  );
  const count = useRendererSelector(store, selectCount);
  const depth = useRendererSelector(store, selectDepth);
  const focus = useRendererSelector(store, selectFocus);
  const inboxOpen = useRendererSelector(store, selectInboxOpen);
  const indent = visualTreeIndent(
    depth,
    metrics.basePadding,
    metrics.depthIndent,
    maximumTreeIndent(metrics),
  );
  const isFocused = focus === "here";
  const tone = isFocused
    ? "bg-accent text-foreground"
    : isInbox
      ? "text-foreground/70 hover:bg-muted hover:text-foreground/88"
      : "text-theme-dim hover:bg-muted hover:text-foreground/85";
  return (
    <div
      className="absolute inset-x-0 top-0"
      style={{ transform: `translateY(${top}px)`, contain: "layout style" }}
    >
      <button
        type="button"
        role="treeitem"
        aria-level={depth}
        {...(isInbox ? { "aria-expanded": inboxOpen } : {})}
        tabIndex={isFocused || (tabIndex === 0 && focus === "unset") ? 0 : -1}
        data-row-key={id}
        onFocus={() => store.setFocusedNode(id)}
        onClick={(event) => {
          const tree = event.currentTarget.closest<HTMLDivElement>('[role="tree"]');
          activateVirtualRow(store, id);
          focusTreeItem({ current: tree }, store.getState().focusedNodeId);
        }}
        style={{ paddingLeft: `${indent}px`, paddingRight: `${metrics.rightPadding}px` }}
        className={`sidebar-tree-row relative flex h-7 w-full items-center overflow-hidden rounded-md border border-transparent text-left text-[12.5px] outline-none active:scale-[0.985] focus-visible:bg-foreground/[0.16] focus-visible:text-foreground ${metrics.isNarrow ? "gap-1" : "gap-1.5"} ${isInbox ? "font-medium" : "font-normal"} ${tone}`}
      >
        {isInbox && <InboxIcon size={14} className="shrink-0 text-muted-foreground/70" />}
        <span className="min-w-0 truncate select-none">
          {isInbox
            ? t("sidebar.inbox")
            : count === 0
              ? t("sidebar.showFewer")
              : t("sidebar.countMore", { count })}
        </span>
        {isInbox && !metrics.isVeryNarrow && (
          <span className="ml-auto min-w-4 shrink-0 text-right text-[11px] font-normal tabular-nums text-theme-dim">
            {count}
          </span>
        )}
      </button>
    </div>
  );
});
