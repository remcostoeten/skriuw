import { useT } from "@/shared/i18n/use-t";
import { memo, useEffect, useMemo, useRef } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { FolderIcon, FolderOpenIcon, LockIcon } from "@/shared/icons/static";
import { visualTreeIndent } from "@skriuw/renderer-core/store/tree";
import { rowDepth, spaceIds } from "@skriuw/renderer-core/store/tree-view";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { fileExtension, openedFileOrigin } from "@/features/transfer/opened-file-origin";
import { restoreRenameReturnFocus } from "../rename-focus";
import { SpaceTile } from "../spaces/space-tile";
import { maximumTreeIndent, type TreeMetrics } from "./metrics";
import { selectSpaceNoteCounts } from "./note-counts";
import { activateNote, renameNode } from "./operations";

const rowBaseClass =
  "sidebar-tree-row relative flex h-7 w-full items-center overflow-hidden rounded-md border border-transparent text-left text-[12.5px] outline-none active:scale-[0.985] focus-visible:bg-foreground/[0.16] focus-visible:text-foreground";

function rowIndentStyle(depth: number, metrics: TreeMetrics): CSSProperties {
  const indent = visualTreeIndent(
    depth,
    metrics.basePadding,
    metrics.depthIndent,
    maximumTreeIndent(metrics),
  );
  return {
    paddingLeft: `${indent}px`,
    paddingRight: `${metrics.rightPadding}px`,
    "--tree-indent": `${indent}px`,
    "--tree-base": `${metrics.basePadding}px`,
    "--tree-step": `${metrics.depthIndent}px`,
  } as CSSProperties;
}

type RowLabelProps = {
  isFolder: boolean;
  isExpanded: boolean;
  isNarrow: boolean;
  icon?: ReactNode;
  grow?: boolean;
  children: ReactNode;
};

function RowLabel({ isFolder, isExpanded, isNarrow, icon, grow = false, children }: RowLabelProps) {
  const Icon = isExpanded ? FolderOpenIcon : FolderIcon;
  return (
    <span
      className={`flex min-w-0 items-center${grow ? " flex-1" : ""} ${isNarrow ? "gap-1" : "gap-1.5"}`}
    >
      {icon ?? (isFolder && <Icon size={14} className="shrink-0 text-muted-foreground/70" />)}
      <span className="flex h-[18px] min-w-0 flex-1 items-center">{children}</span>
    </span>
  );
}

type RowProps = {
  store: RendererStore;
  id: string;
  metrics: TreeMetrics;
  top: number;
  tabIndex: 0 | -1;
  moving?: boolean;
};

export const SidebarRow = memo(function SidebarRow({
  store,
  id,
  metrics,
  top,
  tabIndex,
  moving = false,
}: RowProps) {
  const t = useT();
  const selectNode = useMemo(() => (state: RendererState) => state.nodes.get(id), [id]);
  const selectStatus = useMemo(
    () => (state: RendererState) =>
      Number(state.activeNoteId === id) |
      (Number(state.focusedNodeId === id) << 1) |
      (Number(state.expandedIds.has(id)) << 2) |
      (Number(state.editingNodeId === id) << 3) |
      (Number(state.selectedNodeIds.has(id)) << 4) |
      (Number(state.focusedNodeId === null) << 5) |
      (Number(spaceIds(state).includes(id)) << 6),
    [id],
  );
  const selectLocked = useMemo(
    () => (state: RendererState) => (state.sourceNodes.get(id)?.lockedAt ?? null) !== null,
    [id],
  );
  const selectExtension = useMemo(
    () => (state: RendererState) => {
      const origin = openedFileOrigin(state.importReceipts, id);
      return origin === null ? null : fileExtension(origin);
    },
    [id],
  );
  const selectDepth = useMemo(() => (state: RendererState) => rowDepth(state, id), [id]);
  const selectSpaceCount = useMemo(
    () => (state: RendererState) => selectSpaceNoteCounts(state).get(id),
    [id],
  );
  const node = useRendererSelector(store, selectNode);
  const rowDepthLevel = useRendererSelector(store, selectDepth);
  const spaceCount = useRendererSelector(store, selectSpaceCount);
  const extension = useRendererSelector(store, selectExtension);
  const status = useRendererSelector(store, selectStatus);
  const isLocked = useRendererSelector(store, selectLocked);
  if (!node) {
    return null;
  }
  const isActive = (status & 1) !== 0;
  const isFocused = (status & 2) !== 0;
  const isExpanded = (status & 4) !== 0;
  const isEditing = (status & 8) !== 0;
  const isSelected = (status & 16) !== 0;
  const focusUnset = (status & 32) !== 0;
  const spaceIcon =
    (status & 64) !== 0 ? (
      <SpaceTile store={store} spaceId={id} className="size-4 rounded text-[9px]" />
    ) : undefined;
  const isFolder = node.kind === "folder";
  const rowTabIndex = isFocused || (tabIndex === 0 && focusUnset) ? 0 : -1;
  const stateClass = isFocused
    ? "bg-accent text-foreground"
    : isActive
      ? "bg-muted text-foreground"
      : isSelected
        ? "border-foreground/[0.24] bg-foreground/[0.1] text-foreground"
        : isFolder
          ? "text-foreground/90 hover:bg-muted hover:text-foreground"
          : "text-foreground/60 hover:bg-muted hover:text-foreground/85";
  return (
    <div
      className="absolute inset-x-0 top-0"
      style={{ transform: `translateY(${top}px)`, contain: "layout style" }}
    >
      {isEditing ? (
        <div
          className={`sidebar-tree-row relative flex h-7 w-full items-center overflow-hidden rounded-md border border-border bg-muted text-left text-[12.5px] text-foreground ${isFolder ? "justify-between font-semibold" : "font-normal"}`}
          style={rowIndentStyle(rowDepthLevel, metrics)}
        >
          <RowLabel
            isFolder={isFolder}
            isExpanded={isExpanded}
            isNarrow={metrics.isNarrow}
            icon={spaceIcon}
            grow
          >
            <RenameInput store={store} id={id} initialTitle={node.title} />
          </RowLabel>
        </div>
      ) : (
        <button
          type="button"
          id={`treeitem-${id}`}
          className={`${rowBaseClass} ${isFolder ? "justify-between font-semibold " : "font-normal "}${stateClass}${moving ? " opacity-45" : ""}`}
          style={rowIndentStyle(rowDepthLevel, metrics)}
          role="treeitem"
          aria-level={rowDepthLevel}
          aria-setsize={node.setSize}
          aria-posinset={node.posInSet}
          aria-selected={isSelected}
          {...(isFolder ? { "aria-expanded": isExpanded } : {})}
          tabIndex={rowTabIndex}
          data-row-key={id}
          onFocus={() => store.setFocusedNode(id)}
          onClick={(event) => {
            const selectionMode = event.shiftKey
              ? "range"
              : event.ctrlKey || event.metaKey
                ? "toggle"
                : "replace";
            store.batch(() => {
              store.selectTreeNode(id, selectionMode);
              store.setFocusedNode(id);
              if (selectionMode !== "replace") {
                return;
              }
              if (isFolder) {
                store.toggleExpanded(id);
              } else {
                activateNote(store, id);
              }
            });
          }}
        >
          <RowLabel
            isFolder={isFolder}
            isExpanded={isExpanded}
            isNarrow={metrics.isNarrow}
            icon={spaceIcon}
          >
            <span className="select-none truncate text-left">{node.title}</span>
            {extension !== null && (
              <span className="ml-0.5 shrink-0 select-none text-muted-foreground/50">
                {extension}
              </span>
            )}
          </RowLabel>
          {isLocked && (
            <LockIcon
              size={12}
              aria-label={t("sidebar.locked")}
              className="ml-1.5 shrink-0 text-muted-foreground/60"
            />
          )}
          {isFolder && !metrics.isVeryNarrow && (
            <span className="ml-1.5 min-w-4 shrink-0 text-right text-[11px] font-normal tabular-nums text-theme-dim">
              {spaceCount ?? node.descendantCount}
            </span>
          )}
        </button>
      )}
    </div>
  );
});

type RenameProps = {
  store: RendererStore;
  id: string;
  initialTitle: string;
};

function RenameInput({ store, id, initialTitle }: RenameProps) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const submittedRef = useRef(false);

  function submitRename(value: string): void {
    if (submittedRef.current) {
      return;
    }
    submittedRef.current = true;
    renameNode(store, id, value);
  }

  useEffect(() => {
    const input = inputRef.current;
    if (!input) {
      return;
    }
    input.focus();
    input.setSelectionRange(initialTitle.length, initialTitle.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- caret placement only on mount
  }, []);
  return (
    <input
      ref={inputRef}
      aria-label={t("sidebar.renameNamed", { title: initialTitle })}
      className="m-0 h-[18px] w-full border-none bg-transparent p-0 text-[12.5px] text-foreground caret-foreground outline-none selection:bg-primary/30"
      defaultValue={initialTitle}
      onBlur={(event) => submitRename(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          submitRename(event.currentTarget.value);
          restoreRenameReturnFocus();
        }
        if (event.key === "Escape") {
          submittedRef.current = true;
          store.setEditingNode(null);
          restoreRenameReturnFocus();
        }
        event.stopPropagation();
      }}
    />
  );
}
