import { useT } from "@/shared/i18n/use-t";
import { t } from "@/shared/i18n/translate";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { activateNote } from "@/features/notes/navigation";
import { appRouteHash, journalDayHash } from "@skriuw/renderer-core/route/app-route";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import { journalEntryDateKey } from "@skriuw/renderer-core/journal/days";
import { searchWorkspace } from "@/platform/runtime/commands";
import { useSemanticHits } from "@/features/search/semantic-hits";
import type { CommandRegistry, CommandUiState } from "@/commands/registry";
import type { SearchHit } from "@skriuw/renderer-core/contracts/workspace";
import { projectEntities, type EntityKind, type EntityRow } from "@/features/references/shell";
import { describeSearchFilterProblem } from "@skriuw/renderer-core/search/filter-resolution";
import { applySearchPlan, planWorkspaceSearch } from "@skriuw/renderer-core/search/search-plan";
import { snippetPlainText, snippetSegments } from "@skriuw/renderer-core/search/snippet";
import { CircleIcon, FileTextIcon, SearchIcon, WaypointsIcon } from "@/shared/icons/static";
import { fuzzyMatchScore } from "@/shared/text/fuzzy-match";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { paletteDensity, paletteSize } from "@/features/settings/settings-model";
import { CommandPalette } from "@/commands/command-palette";
import { palettePreviewFor } from "@/app/command-palette-previews";
import { RECENT_NOTES_GROUP, type CommandPaletteItem } from "@/commands/command-palette-model";
import { compactAge, recentNotes } from "@/commands/recent-notes";
import {
  effectiveShortcutKeys,
  shortcutOverridesFromSettings,
  shortcutShadowedByQuit,
} from "@/commands/bindings";
import { useShortcutHints } from "@/commands/hints";
import { SHORTCUT_DEFINITIONS } from "@/commands/definitions";
import type { ShortcutActionId, ShortcutDefinition } from "@/commands/definitions";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";

const PALETTE_SHORTCUT_IDS = ["toggleCommandPalette"] as const;

const SEARCH_DEBOUNCE_MS = 120;
const SEARCH_LIMIT = 8;

const DEFINITION_BY_ID: ReadonlyMap<ShortcutActionId, ShortcutDefinition> = new Map(
  SHORTCUT_DEFINITIONS.map((definition) => [definition.id, definition]),
);

type NoteEntry = {
  id: string;
  title: string;
};

const NOTE_ENTRY_INPUTS = [
  "nodeOrder",
  "nodes",
] as const satisfies readonly (keyof RendererState)[];

const NOTE_ICON = <FileTextIcon size={15} />;

let projectedNotes: { state: RendererState; entries: NoteEntry[] } | null = null;

function selectNoteEntries(state: RendererState): NoteEntry[] {
  if (
    projectedNotes !== null &&
    NOTE_ENTRY_INPUTS.every((input) => projectedNotes!.state[input] === state[input])
  ) {
    return projectedNotes.entries;
  }
  const entries = projectNoteEntries(state);
  projectedNotes = { state, entries };
  return entries;
}

function projectNoteEntries(state: RendererState): NoteEntry[] {
  const notes: NoteEntry[] = [];
  for (const id of state.nodeOrder) {
    const node = state.nodes.get(id);
    if (node?.kind === "note" && node.parentId !== JOURNAL_ROOT_ID) {
      notes.push({ id, title: node.title });
    }
  }
  return notes;
}

/**
 * Full-text hits the palette shows under "Content". Hits whose title already
 * fuzzy-matches the query are dropped: the title index surfaces those in the
 * "Notes" group, so content hits only add notes found by body text. A
 * relationship-filtered query hides that title index, so every hit is kept.
 */
function contentItems(
  store: RendererStore,
  hits: readonly SearchHit[],
  query: string,
  dedupeAgainstTitles: boolean,
  similar = false,
): CommandPaletteItem[] {
  return hits
    .filter((hit) => !dedupeAgainstTitles || fuzzyMatchScore(query, hit.title) === null)
    .map((hit) => ({
      id: `note:${hit.noteId}`,
      label: hit.title,
      hint: similar
        ? t("shell.similarSnippet", { snippet: hit.snippet })
        : snippetPlainText(hit.snippet),
      hintSegments: similar ? undefined : snippetSegments(hit.snippet),
      group: "Content",
      searchOnly: true,
      alwaysShow: true,
      icon: <SearchIcon size={15} />,
      action: () => {
        // Journal entries open on their day in the journal, not as a note.
        const dateKey = journalEntryDateKey(store.getState(), hit.noteId);
        if (dateKey !== null) {
          window.location.hash = journalDayHash(dateKey);
          return;
        }
        activateNote(store, hit.noteId);
      },
    }));
}

/**
 * Tags and people as browsable palette rows, surfaced under the `!t` / `!p`
 * bangs or a text search. Kept `searchOnly` so the idle palette stays lean;
 * selecting one jumps to its management route.
 */
function entityItems(rows: readonly EntityRow[], kind: EntityKind): CommandPaletteItem[] {
  const group = kind === "tag" ? "Tags" : "People";
  const route = kind === "tag" ? "tags" : "people";
  return rows.map((row) => ({
    id: `${kind}:${row.id}`,
    label: row.name,
    hint: t("shell.noteCount", { count: row.noteCount }),
    group,
    searchOnly: true,
    icon: kind === "tag" ? <WaypointsIcon size={15} /> : <CircleIcon size={15} />,
    action: () => {
      window.location.hash = appRouteHash(route);
    },
  }));
}

/**
 * The most recently updated notes, newest first, reached by typing `recents`.
 * Ids stay distinct from the title index so frecency and React keys never
 * collide with the same note's "Notes" row.
 */
function recentNoteItems(store: RendererStore, state: RendererState): CommandPaletteItem[] {
  const now = Date.now();
  return recentNotes(state.noteIds, state.metadata).map((note) => ({
    id: `recent:${note.id}`,
    label: note.title || t("shell.untitled"),
    hint: compactAge(note.updatedAt, now),
    group: RECENT_NOTES_GROUP,
    searchOnly: true,
    icon: <FileTextIcon size={15} />,
    action: () => activateNote(store, note.id),
  }));
}

type Props = {
  store: RendererStore;
  registry: CommandRegistry;
  ui: CommandUiState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function selectPaletteDensity(state: RendererState) {
  return paletteDensity(state.settings);
}

function selectPaletteSize(state: RendererState) {
  return paletteSize(state.settings);
}

export function CommandPaletteHost({ store, registry, ui, open, onOpenChange }: Props) {
  const t = useT();
  const { route, sidebarOpen, metadataOpen, settingsOpen, compact } = ui;
  const [searchQuery, setSearchQuery] = useState("");
  const [hits, setHits] = useState<readonly SearchHit[]>([]);
  const requestRef = useRef(0);

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      setHits([]);
    }
  }, [open]);

  const plan = useMemo(
    () => planWorkspaceSearch(store.getState(), open ? searchQuery : "", SEARCH_LIMIT),
    [store, searchQuery, open],
  );

  useEffect(() => {
    requestRef.current += 1;
    const requestId = requestRef.current;
    if (!plan.requiresFullText) {
      setHits([]);
      return;
    }
    const timer = window.setTimeout(() => {
      searchWorkspace(
        plan.text,
        plan.fullTextLimit,
        plan.allowedNoteIds === null ? null : [...plan.allowedNoteIds],
      )
        .then((results) => {
          if (requestRef.current === requestId) {
            setHits(results);
          }
        })
        .catch((error) => {
          console.error("workspace search rejected", error);
          if (requestRef.current === requestId) {
            setHits([]);
          }
        });
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [plan]);

  const similarHits = useSemanticHits(plan);

  const commandItems = useMemo<CommandPaletteItem[]>(() => {
    if (!open) {
      return [];
    }
    const state = store.getState();
    const overrides = shortcutOverridesFromSettings(state.settings);
    return registry.paletteItems(
      state,
      { route, sidebarOpen, metadataOpen, settingsOpen, compact },
      (actionId) => {
        const definition = DEFINITION_BY_ID.get(actionId);
        if (!definition || overrides[actionId] === null) {
          return "";
        }
        const keys = effectiveShortcutKeys(definition, overrides);
        return shortcutShadowedByQuit(definition, keys, overrides) ? "" : keys;
      },
    );
  }, [open, registry, store, route, sidebarOpen, metadataOpen, settingsOpen, compact, t]);

  const noteItems = useMemo<CommandPaletteItem[]>(() => {
    if (!open) {
      return [];
    }
    return selectNoteEntries(store.getState()).map((note) => ({
      id: `note:${note.id}`,
      label: note.title,
      keywords: ["open"],
      group: "Notes",
      icon: NOTE_ICON,
      action: () => activateNote(store, note.id),
    }));
  }, [open, store]);

  const browseItems = useMemo<CommandPaletteItem[]>(() => {
    if (!open) {
      return [];
    }
    const state = store.getState();
    return [
      ...recentNoteItems(store, state),
      ...entityItems(projectEntities(state, "tag"), "tag"),
      ...entityItems(projectEntities(state, "person"), "person"),
    ];
  }, [open, store, t]);

  const contentItemsForQuery = useMemo<CommandPaletteItem[]>(() => {
    if (!open) {
      return [];
    }
    const results = applySearchPlan(store.getState(), plan, hits, SEARCH_LIMIT);
    const matched = new Set(results.map((hit) => hit.noteId));
    const similar =
      similarHits.length === 0
        ? []
        : applySearchPlan(store.getState(), plan, similarHits, SEARCH_LIMIT).filter(
            (hit) => !matched.has(hit.noteId),
          );
    const dedupe = plan.allowedNoteIds === null;
    return [
      ...contentItems(store, results, plan.text, dedupe),
      ...contentItems(store, similar, plan.text, dedupe, true),
    ];
  }, [open, store, plan, hits, similarHits, t]);

  const items = useMemo(
    () => [...commandItems, ...noteItems, ...browseItems, ...contentItemsForQuery],
    [commandItems, noteItems, browseItems, contentItemsForQuery],
  );

  const previewFor = useCallback(
    (item: CommandPaletteItem) => palettePreviewFor(store.getState(), item.id, Date.now()),
    [store, t],
  );

  const paletteHints = useShortcutHints(store, PALETTE_SHORTCUT_IDS);
  const density = useRendererSelector(store, selectPaletteDensity);
  const size = useRendererSelector(store, selectPaletteSize);

  const notice = plan.resolution.problems.map(describeSearchFilterProblem).join(" ") || null;

  return (
    <CommandPalette
      open={open}
      onOpenChange={onOpenChange}
      items={items}
      onQueryChange={setSearchQuery}
      notice={notice}
      paletteShortcut={paletteHints.toggleCommandPalette}
      previewFor={previewFor}
      density={density}
      size={size}
    />
  );
}
