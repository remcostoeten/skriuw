import { useT } from "@/shared/i18n/use-t";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject, KeyboardEvent as ReactKeyboardEvent } from "react";
import { formatShortcut } from "@remcostoeten/use-shortcut/formatter";
import {
  applyShortcutOverrides,
  clearAllShortcutOverrides,
} from "@/features/settings/update-settings";
import { SearchIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { ShortcutRecorder } from "@/shared/ui/shortcut-recorder";
import type { ShortcutRecorderHandle } from "@/shared/ui/shortcut-recorder";
import {
  QUIT_ACTION_ID,
  effectiveShortcutKeys,
  isDefaultBinding,
  sameCombo,
  sameShortcutOverrides,
  selectShortcutOverrides,
  shortcutDefinition,
} from "@/commands/bindings";
import { SHORTCUT_DEFINITIONS, shortcutGroupTitle } from "@/commands/definitions";
import type { ShortcutActionId, ShortcutDefinition } from "@/commands/definitions";
import {
  analyzeShortcutUsage,
  findShortcutConflict,
  findShortcutShares,
  shortcutsUsingCombo,
} from "@/commands/shortcut-analysis";
import type { ShortcutUsage } from "@/commands/shortcut-analysis";
import { sameShortcutConditions, selectShortcutConditions } from "@/commands/shortcut-conditions";
import {
  filterShortcutSettings,
  shortcutSearchSuggestions,
  shortcutSettingsCount,
} from "@/commands/settings-search";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import {
  selectQuitHoldEnabled,
  selectStoredQuitHoldKey,
  selectStoredShortcutOverrides,
} from "@/features/settings/selectors";
import {
  SegmentedControl,
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsButtonDanger,
  settingsFieldFocus,
  settingsRowDescription,
  settingsSection,
} from "@/shared/ui/settings-controls";
import { useSettingsLedger } from "@/shared/ui/settings-ledger";
import type { SectionProps } from "@/features/settings-dialog/sections";
import { shortcutGroupId } from "@/features/settings-dialog/navigation";
import { QuitSettings } from "./quit-settings";
import { ShortcutRow } from "./shortcut-row";
import type { PendingAssignment } from "./shortcut-row";

const LISTBOX_ID = "shortcut-search-listbox";

const NO_USAGES: readonly ShortcutUsage[] = [];

type ShortcutView = "all" | "changed" | "conflicts" | "shared" | "unbound";

function suggestionOptionId(index: number): string {
  return `shortcut-search-option-${index}`;
}

function hasConflict(usages: readonly ShortcutUsage[] | undefined): boolean {
  return (usages ?? []).some((usage) => usage.overlap === "conflict" || usage.overlap === "prefix");
}

function hasShare(usages: readonly ShortcutUsage[] | undefined): boolean {
  return (usages ?? []).some((usage) => usage.overlap !== "conflict" && usage.overlap !== "prefix");
}

export function ShortcutsSection({
  store,
  recordingCountRef,
}: SectionProps & { recordingCountRef: MutableRefObject<number> }) {
  const t = useT();
  const overrides = useRendererSelector(store, selectShortcutOverrides, sameShortcutOverrides);
  const storedOverrides = useRendererSelector(
    store,
    selectStoredShortcutOverrides,
    sameShortcutOverrides,
  );
  const conditions = useRendererSelector(store, selectShortcutConditions, sameShortcutConditions);
  const holdEnabled = useRendererSelector(store, selectQuitHoldEnabled);
  const storedHoldKey = useRendererSelector(store, selectStoredQuitHoldKey);
  const holdKey = holdEnabled ? storedHoldKey : null;
  const ledger = useSettingsLedger();
  const [query, setQuery] = useState("");
  const [listboxOpen, setListboxOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [view, setView] = useState<ShortcutView>("all");
  const [keyFilter, setKeyFilter] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<ShortcutActionId | null>(null);
  const [pending, setPending] = useState<PendingAssignment | null>(null);
  const [refusal, setRefusal] = useState<{ actionId: ShortcutActionId; message: string } | null>(
    null,
  );
  const [history, setHistory] = useState<readonly ShortcutActionId[]>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const recorderHandles = useRef(new Map<string, ShortcutRecorderHandle>());
  const pendingFocusRef = useRef<ShortcutActionId | null>(null);
  const searching = Boolean(ledger?.search);

  const usage = useMemo(() => analyzeShortcutUsage(overrides, conditions), [overrides, conditions]);
  const keyMatches = useMemo(
    () => (keyFilter === null ? null : shortcutsUsingCombo(overrides, keyFilter)),
    [keyFilter, overrides],
  );
  const counts = useMemo(() => {
    const editable = SHORTCUT_DEFINITIONS.filter((definition) => definition.id !== QUIT_ACTION_ID);
    return {
      changed: editable.filter(
        (definition) =>
          !isDefaultBinding(definition, storedOverrides) || conditions[definition.id] !== undefined,
      ).length,
      conflicts: editable.filter((definition) => hasConflict(usage.get(definition.id))).length,
      shared: editable.filter((definition) => hasShare(usage.get(definition.id))).length,
      unbound: editable.filter((definition) => storedOverrides[definition.id] === null).length,
    };
  }, [conditions, storedOverrides, usage]);

  function inView(definition: ShortcutDefinition): boolean {
    if (keyMatches !== null && !keyMatches.has(definition.id)) {
      return false;
    }
    switch (view) {
      case "all":
        return true;
      case "changed":
        return (
          !isDefaultBinding(definition, storedOverrides) || conditions[definition.id] !== undefined
        );
      case "conflicts":
        return hasConflict(usage.get(definition.id));
      case "shared":
        return hasShare(usage.get(definition.id));
      case "unbound":
        return storedOverrides[definition.id] === null;
    }
  }

  const narrowed = view !== "all" || keyMatches !== null;
  const matchedGroups = filterShortcutSettings(
    storedOverrides,
    ledger?.search ? ledger.query : query,
    narrowed ? SHORTCUT_DEFINITIONS.filter(inView) : SHORTCUT_DEFINITIONS,
  );
  const quitMatches = matchedGroups.some((entry) =>
    entry.definitions.some((definition) => definition.id === QUIT_ACTION_ID),
  );
  const groups = matchedGroups
    .map((entry) => ({
      group: entry.group,
      definitions: entry.definitions.filter((definition) => definition.id !== QUIT_ACTION_ID),
    }))
    .filter((entry) => entry.definitions.length > 0);
  const matchCount = shortcutSettingsCount(matchedGroups);
  const suggestions = shortcutSearchSuggestions(storedOverrides, query);
  const expanded = listboxOpen && suggestions.length > 0;
  const trimmedQuery = query.trim();
  const overrideCount = Object.keys(storedOverrides).length + Object.keys(conditions).length;
  const hasOverrides = overrideCount > 0;
  const previous = history.at(-1) ?? null;

  useEffect(() => {
    function handleWindowKeyDown(event: KeyboardEvent): void {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) {
        return;
      }
      if (event.key.toLowerCase() !== "f" || recordingCountRef.current > 0 || searching) {
        return;
      }
      event.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [recordingCountRef, searching]);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) {
      return;
    }
    const handle = recorderHandles.current.get(target);
    if (handle) {
      pendingFocusRef.current = null;
      handle.focus();
    }
  }, [expandedId, query, view, keyFilter]);

  function reveal(target: ShortcutActionId): void {
    pendingFocusRef.current = target;
    setExpandedId(target);
    setPending(null);
    setRefusal(null);
    const visible = groups.some((entry) =>
      entry.definitions.some((definition) => definition.id === target),
    );
    if (!visible) {
      setView("all");
      setKeyFilter(null);
      setQuery("");
    }
  }

  function jumpTo(target: ShortcutActionId, from: ShortcutActionId): void {
    setHistory((stack) => [...stack, from]);
    reveal(target);
  }

  function jumpBack(): void {
    if (previous === null) {
      return;
    }
    setHistory((stack) => stack.slice(0, -1));
    reveal(previous);
  }

  function toggleRow(id: ShortcutActionId): void {
    setPending(null);
    setRefusal(null);
    setExpandedId((current) => (current === id ? null : id));
  }

  function recordShortcut(definition: ShortcutDefinition, combo: string): null {
    setPending(null);
    setRefusal(null);
    const conflict = findShortcutConflict(overrides, definition.id, combo, holdKey, conditions);
    if (conflict?.slot === "hold" || conflict?.actionId === QUIT_ACTION_ID) {
      setRefusal({
        actionId: definition.id,
        message:
          conflict.slot === "hold"
            ? t("settingsShortcuts.reservedForHoldToQuit")
            : t("settingsShortcuts.reservedForQuit"),
      });
      setExpandedId(definition.id);
      return null;
    }
    if (conflict) {
      const current = effectiveShortcutKeys(definition, storedOverrides);
      setPending({
        actionId: definition.id,
        combo,
        conflict,
        canSwap:
          conflict.slot === "primary" &&
          storedOverrides[definition.id] !== null &&
          findShortcutConflict(
            { ...overrides, [definition.id]: combo },
            conflict.actionId,
            current,
            holdKey,
            conditions,
          ) === null,
      });
      setExpandedId(definition.id);
      return null;
    }
    if (findShortcutShares(overrides, definition.id, combo, conditions).length > 0) {
      setExpandedId(definition.id);
    }
    if (
      storedOverrides[definition.id] !== null &&
      sameCombo(combo, effectiveShortcutKeys(definition, storedOverrides))
    ) {
      return null;
    }
    applyShortcutOverrides(store, [{ actionId: definition.id, combo }]);
    return null;
  }

  function resolvePending(choice: "replace" | "swap" | "assign" | "cancel"): void {
    const current = pending;
    setPending(null);
    if (!current || choice === "cancel") {
      return;
    }
    const assign = { actionId: current.actionId, combo: current.combo };
    if (choice === "assign") {
      applyShortcutOverrides(store, [assign]);
      return;
    }
    const theirs =
      choice === "replace"
        ? null
        : effectiveShortcutKeys(shortcutDefinition(current.actionId), storedOverrides);
    applyShortcutOverrides(store, [assign, { actionId: current.conflict.actionId, combo: theirs }]);
  }

  function closeListbox(): void {
    setListboxOpen(false);
    setActiveIndex(-1);
  }

  function acceptSuggestion(suggestion: string): void {
    setQuery(suggestion);
    closeListbox();
  }

  function handleSearchKeyDown(event: ReactKeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") {
      if (expanded) {
        event.preventDefault();
        event.stopPropagation();
        closeListbox();
        return;
      }
      if (query.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        setQuery("");
      }
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (suggestions.length === 0) {
        return;
      }
      event.preventDefault();
      if (!expanded) {
        setListboxOpen(true);
        setActiveIndex(event.key === "ArrowDown" ? 0 : suggestions.length - 1);
        return;
      }
      const delta = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((activeIndex + delta + suggestions.length) % suggestions.length);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      const active = expanded ? suggestions[activeIndex] : undefined;
      if (active !== undefined) {
        acceptSuggestion(active);
        return;
      }
      closeListbox();
      const first = groups[0]?.definitions[0];
      if (trimmedQuery.length > 0 && first) {
        recorderHandles.current.get(first.id)?.startRecording();
      }
    }
  }

  function trackRecording(recording: boolean): void {
    recordingCountRef.current += recording ? 1 : -1;
  }

  const viewOptions: readonly { value: ShortcutView; label: string }[] = [
    { value: "all", label: t("settingsShortcuts.all") },
    {
      value: "changed",
      label:
        counts.changed > 0
          ? t("settingsShortcuts.changedCount", { count: counts.changed })
          : t("settingsShortcuts.changed"),
    },
    {
      value: "conflicts",
      label:
        counts.conflicts > 0
          ? t("settingsShortcuts.conflictsCount", { count: counts.conflicts })
          : t("settingsShortcuts.conflicts"),
    },
    {
      value: "shared",
      label:
        counts.shared > 0
          ? t("settingsShortcuts.sharedCount", { count: counts.shared })
          : t("settingsShortcuts.shared"),
    },
    {
      value: "unbound",
      label:
        counts.unbound > 0
          ? t("settingsShortcuts.unboundCount", { count: counts.unbound })
          : t("settingsShortcuts.unbound"),
    },
  ];

  return (
    <section aria-label={t("settingsShortcuts.keyboardShortcuts")} className={settingsSection}>
      <SettingsGroup
        id="all"
        title={t("settingsShortcuts.allShortcuts")}
        hint={t("settingsShortcuts.clickAShortcutThenPressA")}
        keywords={t("settingsShortcuts.shortcutKeywords")}
      >
        <SettingsRow
          label={t("settingsShortcuts.filterShortcuts")}
          detail={t("settingsShortcuts.filterJumps", { keys: formatShortcut("mod+f") })}
          notes={
            <span role="status" className={settingsRowDescription}>
              {trimmedQuery.length > 0 ? t("settingsShortcuts.matches", { count: matchCount }) : ""}
            </span>
          }
          className="items-start"
        >
          <div className="group relative w-[min(240px,48%)] max-[620px]:w-full">
            <SearchIcon
              size={13}
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-[9px] -translate-y-1/2 text-theme-dim transition-colors duration-150 group-focus-within:text-foreground"
            />
            <input
              ref={searchInputRef}
              type="search"
              role="combobox"
              value={query}
              className={cn(
                "h-[30px] w-full rounded-[7px] border border-border bg-background py-[5px] pr-2.5 pl-7 text-[12.5px] text-foreground placeholder:text-theme-dim [&::-webkit-search-cancel-button]:hidden",
                settingsFieldFocus,
              )}
              placeholder={t("settingsShortcuts.filterPlaceholder", {
                keys: formatShortcut("mod+f"),
              })}
              aria-label={t("settingsShortcuts.filterShortcuts")}
              aria-keyshortcuts="Control+F"
              aria-expanded={expanded}
              aria-controls={LISTBOX_ID}
              aria-autocomplete="list"
              aria-activedescendant={
                expanded && activeIndex >= 0 ? suggestionOptionId(activeIndex) : undefined
              }
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                setListboxOpen(true);
                setActiveIndex(-1);
              }}
              onKeyDown={handleSearchKeyDown}
              onBlur={closeListbox}
            />
            <ul
              id={LISTBOX_ID}
              role="listbox"
              aria-label={t("settingsShortcuts.matchingShortcuts")}
              className={cn(
                "absolute inset-x-0 top-full z-[3] mt-1 m-0 list-none overflow-hidden rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md",
                !expanded && "hidden",
              )}
            >
              {suggestions.map((suggestion, index) => (
                <li
                  key={suggestion}
                  id={suggestionOptionId(index)}
                  role="option"
                  aria-selected={index === activeIndex}
                  className={cn(
                    "cursor-pointer rounded-md px-2 py-1.5 text-xs",
                    index === activeIndex && "bg-theme-hover text-foreground",
                  )}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseMove={() => setActiveIndex(index)}
                  onClick={() => acceptSuggestion(suggestion)}
                >
                  {suggestion}
                </li>
              ))}
            </ul>
          </div>
        </SettingsRow>
        <SettingsRow
          label={t("settingsShortcuts.findByKeys")}
          detail={t("settingsShortcuts.findByKeysDetail")}
        >
          <ShortcutRecorder
            value={keyFilter ?? ""}
            emptyLabel={t("settingsShortcuts.pressKeys")}
            isDefault={keyFilter === null}
            aria-label={t("settingsShortcuts.findByKeysLabel")}
            onRecordingChange={trackRecording}
            onRecord={(combo) => {
              setKeyFilter(combo);
              return null;
            }}
            onReset={() => setKeyFilter(null)}
          />
        </SettingsRow>
        <SettingsRow label={t("settingsShortcuts.show")} stack>
          <SegmentedControl
            label={t("settingsShortcuts.showShortcuts")}
            value={view}
            options={viewOptions}
            onChange={setView}
          />
        </SettingsRow>
        {hasOverrides && (
          <SettingsRow
            label={t("settingsShortcuts.resetAllShortcutsToDefaults")}
            detail={t("settingsShortcuts.resetDetail", { count: overrideCount })}
            changed
          >
            <button
              type="button"
              className={cn(settingsButton, settingsButtonDanger)}
              aria-label={t("settingsShortcuts.resetAllShortcutsToDefaults")}
              onClick={() => clearAllShortcutOverrides(store)}
            >
              {t("settingsShortcuts.resetAll")}
            </button>
          </SettingsRow>
        )}
        {!searching && (trimmedQuery.length > 0 || narrowed) && matchCount === 0 && (
          <p className="m-0 py-3 text-xs text-theme-secondary">
            {trimmedQuery.length > 0
              ? `${t("settingsShortcuts.noShortcutsMatch")}${trimmedQuery}”.`
              : t("settingsShortcuts.noShortcutsHere")}
          </p>
        )}
      </SettingsGroup>
      {previous !== null && (
        <div className="sticky top-2 z-[2] mb-4 flex items-center justify-between gap-3 rounded-lg border border-border bg-popover px-3 py-1.5 text-xs shadow-sm">
          <span className="text-theme-secondary">
            {t("settingsShortcuts.cameFrom")}
            {shortcutDefinition(previous).label}”
          </span>
          <span className="flex items-center gap-1">
            <button
              type="button"
              className="cursor-pointer rounded-[5px] px-1.5 py-0.5 font-medium text-foreground hover:bg-theme-hover"
              onClick={jumpBack}
            >
              {t("settingsShortcuts.back")}
            </button>
            <button
              type="button"
              className="cursor-pointer rounded-[5px] px-1.5 py-0.5 text-theme-secondary hover:bg-theme-hover hover:text-foreground"
              onClick={() => setHistory([])}
            >
              {t("settingsShortcuts.done")}
            </button>
          </span>
        </div>
      )}
      {quitMatches && (
        <QuitSettings
          store={store}
          overrides={overrides}
          storedOverrides={storedOverrides}
          recordingCountRef={recordingCountRef}
        />
      )}
      {groups.map(({ group, definitions }) => (
        <SettingsGroup key={group} id={shortcutGroupId(group)} title={shortcutGroupTitle(group)}>
          {definitions.map((definition) => (
            <ShortcutRow
              key={definition.id}
              store={store}
              definition={definition}
              storedOverrides={storedOverrides}
              overrides={overrides}
              conditions={conditions}
              usages={usage.get(definition.id) ?? NO_USAGES}
              expanded={expandedId === definition.id}
              pending={pending?.actionId === definition.id ? pending : null}
              refusal={refusal?.actionId === definition.id ? refusal.message : null}
              handleRef={(handle) => {
                if (handle) {
                  recorderHandles.current.set(definition.id, handle);
                } else {
                  recorderHandles.current.delete(definition.id);
                }
              }}
              onToggle={() => toggleRow(definition.id)}
              onRecord={(combo) => recordShortcut(definition, combo)}
              onRecordingChange={trackRecording}
              onJump={(target) => jumpTo(target, definition.id)}
              onResolve={resolvePending}
            />
          ))}
        </SettingsGroup>
      ))}
    </section>
  );
}
