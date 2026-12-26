import { useT } from "@/shared/i18n/use-t";
import { FolderInputIcon } from "@/shared/icons/static";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { activeSpaceId } from "@skriuw/renderer-core/store/tree-view";
import { moveDropTarget } from "@skriuw/renderer-core/store/tree-drop";

type Props = {
  store: RendererStore;
  ids: readonly string[];
};

function selectFocusedNodeId(state: RendererState) {
  return state.focusedNodeId;
}

export function MoveBanner({ store, ids }: Props) {
  const t = useT();
  const moveFocusId = useRendererSelector(store, selectFocusedNodeId);
  const state = store.getState();
  const { nodes } = state;
  const spaceId = activeSpaceId(state);
  const rootLabel =
    spaceId === null
      ? t("sidebar.topLevel")
      : (nodes.get(spaceId)?.title ?? t("sidebar.spaceFallbackLower"));
  const target = moveDropTarget(nodes, moveFocusId);
  const targetLabel =
    target.kind === "root-gap"
      ? rootLabel
      : (nodes.get(target.id)?.title ?? t("sidebar.folderFallbackLower"));
  return (
    <div className="mx-1.5 mb-1 flex items-center gap-2 border border-foreground/20 bg-foreground/[0.08] px-2.5 py-1.5 text-[11px] font-medium text-foreground">
      <FolderInputIcon size={14} className="shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">
        {t("sidebar.movingItems", { count: ids.length })} →{" "}
        <span className="text-foreground">{targetLabel}</span>
      </span>
      <span className="ml-auto shrink-0 text-muted-foreground">{t("sidebar.moveKeys")}</span>
    </div>
  );
}
