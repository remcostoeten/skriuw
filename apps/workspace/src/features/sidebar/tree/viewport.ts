import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UIEvent } from "react";
import { virtualTreeWindow } from "@skriuw/renderer-core/store/tree";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { TreeRef } from "./focus";

const TREE_OVERSCAN_ROWS = 3;
const MAX_RENDERED_TREE_ROWS = 80;

export type TreeWindow = ReturnType<typeof virtualTreeWindow>;

export type TreeViewport = {
  rowPitch: number;
  treeWindow: TreeWindow;
  onScroll: (event: UIEvent<HTMLDivElement>) => void;
};

/**
 * @name treeRowPitch
 * @description Distance between the tops of two adjacent tree rows: the row
 * height plus the one-pixel gap between rows.
 *
 * @example
 * const rowPitch = treeRowPitch(touchRows ? 44 : 34);
 */
export function treeRowPitch(rowHeight: number): number {
  return rowHeight + 1;
}

export function useTreeViewport(
  store: RendererStore,
  treeRef: TreeRef,
  rowHeight: number,
  visibleCount: number,
  isSearchOpen: boolean,
): TreeViewport {
  const [treeScrollRow, setTreeScrollRow] = useState(0);
  const [treeViewportHeight, setTreeViewportHeight] = useState(0);
  const rowPitch = treeRowPitch(rowHeight);
  const scrollTopRef = useRef(0);
  const scrollFrameRef = useRef<number | null>(null);
  const rowPitchRef = useRef(rowPitch);
  rowPitchRef.current = rowPitch;

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    scrollTopRef.current = event.currentTarget.scrollTop;
    if (scrollFrameRef.current !== null) {
      return;
    }
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      setTreeScrollRow(Math.floor(scrollTopRef.current / rowPitchRef.current));
    });
  }, []);

  useEffect(
    () => () => {
      if (scrollFrameRef.current !== null) {
        cancelAnimationFrame(scrollFrameRef.current);
        scrollFrameRef.current = null;
      }
    },
    [],
  );

  useEffect(() => {
    function revealFocusedNode() {
      const element = treeRef.current;
      const state = store.getState();
      const focusedId = state.focusedNodeId;
      const index = focusedId ? state.visibleIds.indexOf(focusedId) : -1;
      element?.removeAttribute("aria-activedescendant");
      if (!element || index < 0 || focusedId === null) {
        return;
      }
      const pitch = treeRowPitch(rowHeight);
      const top = index * pitch;
      const bottom = top + pitch;
      let nextScrollTop = element.scrollTop;
      if (top < element.scrollTop) {
        nextScrollTop = top;
      } else if (bottom > element.scrollTop + element.clientHeight) {
        nextScrollTop = bottom - element.clientHeight;
      }
      if (nextScrollTop !== element.scrollTop) {
        element.scrollTop = nextScrollTop;
        setTreeScrollRow(Math.floor(nextScrollTop / pitch));
      }
    }
    revealFocusedNode();
    return store.subscribe((state) => state.focusedNodeId, revealFocusedNode);
  }, [rowHeight, isSearchOpen, store]);

  useEffect(() => {
    const element = treeRef.current;
    if (!element) {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const height = entries[0]?.contentRect.height;
      if (height !== undefined) {
        setTreeViewportHeight(height);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [isSearchOpen]);

  const treeWindow = useMemo(
    () =>
      virtualTreeWindow(
        visibleCount,
        treeScrollRow * rowPitch,
        Math.max(rowPitch, treeViewportHeight),
        rowPitch,
        TREE_OVERSCAN_ROWS,
        MAX_RENDERED_TREE_ROWS,
      ),
    [rowPitch, treeScrollRow, treeViewportHeight, visibleCount],
  );

  return { rowPitch, treeWindow, onScroll };
}
