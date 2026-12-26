import "./database.css";
import { Suspense, lazy, useCallback, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { DatabaseScopeStatus } from "@skriuw/renderer-core/database/rows";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { renameNode } from "@/features/notes/operations";
import { activateReference } from "@/features/references/shell";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { COMPACT_EMPTY_STATE_STYLE, EMPTY_STATE_COLORS } from "@/shared/empty-state/app-theme";
import { EmptyState, type EmptyStateAction } from "@/shared/empty-state/empty-state";
import { IconStack, SearchIllustration } from "@/shared/empty-state/illustrations";
import { CloseIcon, DatabaseIcon } from "@/shared/icons/static";
import { DatabaseBoard } from "./view/board";
import { DatabaseTable } from "./view/table";
import { DatabaseToolbar } from "./view/toolbar";
import { useDatabase } from "./view/use-database";

const PropertySuggestions = lazy(async () => ({
  default: (await import("@/features/ai/property-suggestions")).PropertySuggestionsDialog,
}));

function selectAiEnabled(state: RendererState): boolean {
  return state.settings.aiEnabled === true;
}

type Props = {
  store: RendererStore;
  folderId: string | null;
  windowControls: ReactNode;
  sidebarToggle: ReactNode;
};

const UNAVAILABLE: Readonly<Record<Exclude<DatabaseScopeStatus, "ready">, string>> = {
  get missing() {
    return t("database.folderGone");
  },
  get trashed() {
    return t("database.folderTrashed");
  },
  get journal() {
    return t("database.journalNotDatabase");
  },
  get "not-folder"() {
    return t("database.onlyFolders");
  },
};

const keyHintClass =
  "m-0 flex flex-wrap gap-x-3.5 gap-y-1.5 whitespace-nowrap px-[var(--db-gutter)] pt-2 pb-2.5 text-[10.5px] text-theme-dim";

const FIRST_ROW_SELECTOR = '[data-cell="1:0"], [data-note-id][tabindex="0"]';

function summaryText(status: DatabaseScopeStatus, shown: number, total: number): string {
  if (status !== "ready") return t("database.notAvailable");
  if (shown === total) return t("database.noteCount", { count: total });
  return t("database.shownOfTotal", { shown, total });
}

/**
 * A folder's notes, or every note, as a table or board over their
 * properties. Reads come from the store through narrow selectors and every
 * edit is an ordinary note or property operation, so the view adds nothing to
 * navigation or startup.
 */
export function DatabaseView({ store, folderId, windowControls, sidebarToggle }: Props) {
  const t = useT();
  const model = useDatabase(store, folderId);
  const aiEnabled = useRendererSelector(store, selectAiEnabled);
  const [suggesting, setSuggesting] = useState(false);
  const mainRef = useRef<HTMLElement>(null);
  const openNote = useCallback(
    (noteId: string) => activateReference(store, "note", noteId),
    [store],
  );
  const rename = useCallback(
    (noteId: string, title: string) => renameNode(store, noteId, title),
    [store],
  );
  const total = model.rows.length;
  const shown = model.arranged.rows.length;
  const inactive = model.arranged.inactiveFilters.length;
  const ready = model.status === "ready";
  const searching = model.search.trim() !== "";
  const filtering = model.view.filters.length > 0;

  function newNote(): void {
    const noteId = model.createNote("");
    if (noteId !== null) openNote(noteId);
  }

  function focusFirstRow(): void {
    mainRef.current?.querySelector<HTMLElement>(FIRST_ROW_SELECTOR)?.focus();
  }

  function unmatchedActions(): EmptyStateAction[] {
    const actions: EmptyStateAction[] = [];
    if (searching) {
      actions.push({
        id: "clear-search",
        label: t("database.clearSearch"),
        variant: "secondary",
        onClick: () => model.setSearch(""),
      });
    }
    if (filtering) {
      actions.push({
        id: "clear-filters",
        label: t("database.clearFilters"),
        variant: "secondary",
        onClick: () => model.updateView({ filters: [] }),
      });
    }
    return actions;
  }

  return (
    <main
      ref={mainRef}
      className="database-page relative col-[3/-1] grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] bg-theme-editor"
      aria-labelledby="database-title"
    >
      {windowControls}
      <div className="absolute left-2 top-1.5 flex">{sidebarToggle}</div>
      <header className="px-[var(--db-gutter)] pb-2.5">
        <div className="flex h-11 min-w-0 items-center gap-3 pl-[max(0px,calc(44px-var(--db-gutter)))]">
          <h1
            id="database-title"
            className="m-0 min-w-0 truncate text-[15px] font-medium tracking-[-0.01em] text-foreground"
          >
            {model.title}
          </h1>
          <p className="m-0 shrink-0 text-[12.5px] tabular-nums text-theme-secondary">
            {summaryText(model.status, shown, total)}
          </p>
        </div>
        {ready && (
          <div className="mt-1.5">
            <DatabaseToolbar
              model={model}
              folderScoped={folderId !== null}
              onNewNote={newNote}
              onLeaveSearch={focusFirstRow}
              onSuggest={aiEnabled && shown > 0 ? () => setSuggesting(true) : undefined}
            />
          </div>
        )}
        {model.problem && (
          <p role="status" className="mt-2.5 mb-0 text-xs leading-[1.45] text-theme-secondary">
            {model.problem}
          </p>
        )}
        {inactive > 0 && (
          <p role="status" className="mt-2.5 mb-0 text-xs leading-[1.45] text-theme-secondary">
            {t("database.oneInactiveFilter", { count: inactive })}
          </p>
        )}
        {model.notice && (
          <div
            role="alert"
            className="mt-2.5 flex items-center gap-2.5 rounded-lg border border-destructive/25 bg-destructive/10 py-1.5 pr-2 pl-3 text-[12.5px] text-destructive"
          >
            <span className="min-w-0 flex-1">{model.notice}</span>
            <button
              type="button"
              aria-label={t("database.dismiss")}
              className="inline-flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-md text-current opacity-80 outline-none transition-[background-color,opacity] duration-150 hover:bg-destructive/15 hover:opacity-100 focus-visible:bg-destructive/15 focus-visible:opacity-100"
              onClick={() => model.setNotice(null)}
            >
              <CloseIcon size={11} />
            </button>
          </div>
        )}
      </header>

      {model.status !== "ready" ? (
        <div className="w-[min(480px,calc(100%-40px))] place-self-center">
          <EmptyState
            colors={EMPTY_STATE_COLORS}
            illustration={<IconStack icon={<DatabaseIcon />} />}
            title={t("database.nothingToShow")}
            description={UNAVAILABLE[model.status]}
          />
        </div>
      ) : total === 0 ? (
        <div className="w-[min(480px,calc(100%-40px))] place-self-center pb-16">
          <EmptyState
            colors={EMPTY_STATE_COLORS}
            illustration={<IconStack icon={<DatabaseIcon />} />}
            title={t("database.noNotesHere")}
            description={
              folderId === null ? t("database.allNotesAppear") : t("database.folderNotesAppear")
            }
            actions={[{ id: "new-note", label: t("database.newNote"), onClick: newNote }]}
          />
        </div>
      ) : shown === 0 ? (
        <div className="w-[min(480px,calc(100%-40px))] place-self-center pb-16">
          <EmptyState
            colors={EMPTY_STATE_COLORS}
            style={COMPACT_EMPTY_STATE_STYLE}
            illustration={<SearchIllustration />}
            title={
              searching
                ? t("database.noNotesMatchQuery", { query: model.search.trim() })
                : t("database.noNotesMatch")
            }
            description={
              filtering
                ? t("database.hiddenByFilters", { count: total })
                : t("database.searchAsYouType")
            }
            actions={unmatchedActions()}
          />
        </div>
      ) : model.view.layout === "board" ? (
        <DatabaseBoard model={model} onOpenNote={openNote} />
      ) : (
        <DatabaseTable model={model} onOpenNote={openNote} onRename={rename} />
      )}

      {suggesting && aiEnabled && (
        <Suspense fallback={null}>
          <PropertySuggestions
            store={store}
            rows={model.arranged.rows}
            columns={model.columns}
            onClose={() => setSuggesting(false)}
          />
        </Suspense>
      )}

      {ready && shown > 0 && (
        <p id="database-keyboard-help" data-keyboard-hint="" className={keyHintClass}>
          {model.view.layout === "board" ? (
            <>
              <span>
                <kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd> {t("database.move")}
              </span>
              <span>
                <kbd>Enter</kbd> {t("database.openNote")}
              </span>
              <span>
                <kbd>Alt</kbd> <kbd>←</kbd> <kbd>→</kbd> {t("database.moveCardNext")}
              </span>
            </>
          ) : (
            <>
              <span>
                <kbd>←</kbd> <kbd>↑</kbd> <kbd>↓</kbd> <kbd>→</kbd> {t("database.move")}
              </span>
              <span>
                <kbd>Enter</kbd> {t("database.openOrEdit")}
              </span>
              <span>
                <kbd>Ctrl</kbd> <kbd>Enter</kbd> {t("database.openFromAnyCell")}
              </span>
              <span>
                <kbd>F2</kbd> {t("database.renameOrEdit")}
              </span>
              <span>
                <kbd>Space</kbd> {t("database.toggle")}
              </span>
              <span>
                <kbd>1</kbd> {t("database.to")} <kbd>5</kbd> {t("database.rate")}
              </span>
              <span>
                <kbd>Delete</kbd> {t("database.clear")}
              </span>
            </>
          )}
        </p>
      )}
    </main>
  );
}
