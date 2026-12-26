import { useT } from "@/shared/i18n/use-t";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { useMediaQuery } from "@/shared/viewport/use-media-query";
import { SidebarCalendar } from "@/features/journal/calendar";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { activeSpaceId } from "@skriuw/renderer-core/store/tree-view";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { TreeContextMenu } from "./context-menu/tree-menu";
import { selectPinnedIds } from "./pinned-ids";
import { MoveBanner } from "./drag/move-banner";
import { useMoveMode } from "./drag/move-mode";
import { HeaderActions } from "./header/actions";
import { SearchField } from "./search/field";
import { SidebarSearchResults } from "./search/results";
import { SavedSearchList } from "./search/saved-searches";
import { useSidebarSearch } from "./search/state";
import { EmptySpace } from "./spaces/empty-space";
import { onSpacePanelRequest, type SpacePanel } from "./spaces/request";
import { SpaceSwitcher } from "./spaces/switcher";
import { focusTreeItem } from "./tree/focus";
import { handleTreeKeyDown } from "./tree/keyboard";
import { TreeList } from "./tree/list";
import { useTreeMetrics } from "./tree/metrics";
import { activateNote, revealNode, trashSelectedNodes } from "./tree/operations";
import { PinnedSection } from "./tree/pinned-section";
import { useTreePointer } from "./tree/pointer";
import { treeRowPitch } from "./tree/viewport";

type Props = {
  store: RendererStore;
  onOpenCommandPalette: () => void;
};

function selectVisibleIds(state: RendererState) {
  return state.visibleIds;
}

/** The open space's name while it holds nothing, otherwise null. */
function selectEmptySpaceTitle(state: RendererState): string | null {
  const spaceId = state.visibleIds.length === 0 ? activeSpaceId(state) : null;
  return spaceId === null ? null : (state.nodes.get(spaceId)?.title ?? "");
}

function sameIdList(left: readonly string[], right: readonly string[]): boolean {
  return (
    left === right ||
    (left.length === right.length && left.every((id, index) => id === right[index]))
  );
}

function selectCompactSidebar(state: RendererState) {
  return state.settings.compactSidebar === true;
}

function selectShowTreeGuides(state: RendererState) {
  return state.settings["showTreeGuides"] === true;
}

export const Sidebar = memo(function Sidebar({ store, onOpenCommandPalette }: Props) {
  const t = useT();
  const visibleIds = useRendererSelector(store, selectVisibleIds, sameIdList);
  const pinnedIds = useRendererSelector(store, selectPinnedIds, sameIdList);
  const compactSidebar = useRendererSelector(store, selectCompactSidebar);
  const showTreeGuides = useRendererSelector(store, selectShowTreeGuides);
  const emptySpaceTitle = useRendererSelector(store, selectEmptySpaceTitle);
  const [spacePanel, setSpacePanel] = useState<SpacePanel | null>(null);
  const asideRef = useRef<HTMLElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const touchRows = useMediaQuery("(pointer: coarse)");
  const metrics = useTreeMetrics(asideRef);
  const effectiveCompact = compactSidebar || metrics.isNarrow;
  const rowHeight = touchRows ? 44 : effectiveCompact ? 24 : 28;
  const search = useSidebarSearch(store, treeRef);
  const moveMode = useMoveMode(store, visibleIds);
  const pointer = useTreePointer(store, treeRef, treeRowPitch(rowHeight), (id) =>
    trashSelectedNodes(store, id),
  );

  const keyboardRef = useRef({ moveMode, openSearch: search.open });
  keyboardRef.current = { moveMode, openSearch: search.open };
  const onTreeKeyDown = useCallback(
    (event: KeyboardEvent) => handleTreeKeyDown(event, { store, treeRef, ...keyboardRef.current }),
    [store],
  );

  const closeSearchRef = useRef(search.close);
  closeSearchRef.current = search.close;
  useEffect(
    () =>
      onSpacePanelRequest((panel) => {
        closeSearchRef.current();
        setSpacePanel((current) => (current === panel ? null : panel));
      }),
    [],
  );

  function focusTree(): void {
    requestAnimationFrame(() => {
      if (store.getState().editingNodeId === null) {
        treeRef.current?.focus();
      }
    });
  }

  function onPinnedSelect(id: string): void {
    const node = store.getState().nodes.get(id);
    if (!node) {
      return;
    }
    revealNode(store, id);
    if (node.kind === "folder") {
      if (!store.getState().expandedIds.has(id)) {
        store.toggleExpanded(id);
      }
    } else {
      activateNote(store, id);
    }
    focusTreeItem(treeRef, id);
  }

  return (
    <aside
      ref={asideRef}
      aria-label={t("sidebar.sidebar")}
      className={`flex h-full min-w-0 flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground${effectiveCompact ? " sidebar-compact" : ""}${touchRows ? " sidebar-touch" : ""}${showTreeGuides ? " sidebar-guides" : ""}`}
    >
      <div
        className={`relative flex h-11 shrink-0 items-center overflow-hidden border-b border-sidebar-border ${metrics.isNarrow ? "px-1.5" : "px-3"}`}
      >
        <HeaderActions
          store={store}
          isNarrow={metrics.isNarrow}
          isSearchOpen={search.isOpen}
          searchTriggerRef={search.triggerRef}
          onOpenSearch={search.open}
          onOpenCommandPalette={onOpenCommandPalette}
        />
        <SearchField search={search} />
      </div>
      <div ref={search.savedSearchesRef} onBlur={search.onAreaBlur} className="shrink-0">
        <SavedSearchList
          store={store}
          query={search.trimmedQuery}
          onSelect={search.selectSavedSearch}
        />
      </div>
      {search.trimmedQuery ? (
        <SidebarSearchResults
          ref={search.resultsRef}
          store={store}
          query={search.trimmedQuery}
          onKeyDown={search.onResultsKeyDown}
          onBlur={search.onAreaBlur}
          onFolderSelect={search.onFolderSelect}
          onNoteSelect={search.onNoteSelect}
        />
      ) : (
        <>
          <SpaceSwitcher
            store={store}
            panel={spacePanel}
            onPanelChange={setSpacePanel}
            onOpened={focusTree}
          />
          {moveMode.ids !== null && <MoveBanner store={store} ids={moveMode.ids} />}
          <TreeContextMenu
            store={store}
            asideRef={asideRef}
            touch={pointer.touch}
            onMove={moveMode.start}
          >
            {pinnedIds.length > 0 && (
              <PinnedSection store={store} ids={pinnedIds} onSelect={onPinnedSelect} />
            )}
            {emptySpaceTitle !== null ? (
              <EmptySpace store={store} treeRef={treeRef} title={emptySpaceTitle} />
            ) : (
              <TreeList
                store={store}
                treeRef={treeRef}
                visibleIds={visibleIds}
                metrics={metrics}
                rowHeight={rowHeight}
                isSearchActive={search.trimmedQuery !== ""}
                touchRows={touchRows}
                movingSet={moveMode.movingSet}
                dropTarget={pointer.dropTarget}
                pointer={pointer.handlers}
                onKeyDown={onTreeKeyDown}
              />
            )}
            <SidebarCalendar store={store} />
          </TreeContextMenu>
        </>
      )}
    </aside>
  );
});
