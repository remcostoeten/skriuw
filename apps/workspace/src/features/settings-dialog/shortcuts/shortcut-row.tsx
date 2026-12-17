import type { Ref } from "react";
import { formatShortcut } from "@remcostoeten/use-shortcut/formatter";
import { cn } from "@skriuw/shared/helpers/cn";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import {
  effectiveShortcutKeys,
  isDefaultBinding,
  shortcutDefinition,
  shortcutShadowedByQuit,
} from "@/commands/bindings";
import type { ShortcutConflict, ShortcutOverrides } from "@/commands/bindings";
import type { ShortcutActionId, ShortcutDefinition } from "@/commands/definitions";
import type { ShortcutUsage } from "@/commands/shortcut-analysis";
import {
  comboCanFireWhileTyping,
  shortcutConditionEditable,
  shortcutConditionLabel,
  shortcutDefaultRoutes,
  shortcutRouteLabel,
  shortcutRoutes,
  shortcutTakesPrecedence,
  shortcutWorksWhileTyping,
} from "@/commands/shortcut-conditions";
import type { ShortcutConditions } from "@/commands/shortcut-conditions";
import {
  applyShortcutOverrides,
  clearShortcutOverride,
  setShortcutCondition,
} from "@/features/settings/update-settings";
import { SettingsRow, settingsToggleInput } from "@/shared/ui/settings-controls";
import { settingsCopy } from "@/shared/ui/settings-copy";
import { ShortcutRecorder } from "@/shared/ui/shortcut-recorder";
import type { ShortcutRecorderHandle } from "@/shared/ui/shortcut-recorder";

export type PendingAssignment = {
  actionId: ShortcutActionId;
  combo: string;
  conflict: ShortcutConflict;
  canSwap: boolean;
};

type Props = {
  store: RendererStore;
  definition: ShortcutDefinition;
  storedOverrides: ShortcutOverrides;
  overrides: ShortcutOverrides;
  conditions: ShortcutConditions;
  usages: readonly ShortcutUsage[];
  expanded: boolean;
  pending: PendingAssignment | null;
  refusal: string | null;
  handleRef: Ref<ShortcutRecorderHandle>;
  onToggle: () => void;
  onRecord: (combo: string) => null;
  onRecordingChange: (recording: boolean) => void;
  onJump: (target: ShortcutActionId) => void;
  onResolve: (choice: "replace" | "swap" | "assign" | "cancel") => void;
};

const chipClass =
  "inline-flex h-[22px] cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[11px] whitespace-nowrap transition-colors duration-150";

const linkClass =
  "cursor-pointer rounded-[5px] px-1.5 py-0.5 text-[11.5px] font-medium text-foreground hover:bg-theme-hover";

function formatKeys(keys: string): string {
  return keys
    .split(" then ")
    .map((step) => formatShortcut(step))
    .join(" then ");
}

function usageSummary(usages: readonly ShortcutUsage[]): {
  conflicts: number;
  shared: number;
} {
  const conflicts = usages.filter(
    (usage) => usage.overlap === "conflict" || usage.overlap === "prefix",
  ).length;
  return { conflicts, shared: usages.length - conflicts };
}

function usageExplanation(definition: ShortcutDefinition, usage: ShortcutUsage): string {
  const other = shortcutDefinition(usage.actionId);
  switch (usage.overlap) {
    case "conflict":
      return "Both fire on the same keypress.";
    case "prefix":
      return usage.keys.includes(" then ")
        ? `Its sequence ${formatKeys(usage.keys)} starts with this key, so both react.`
        : "This sequence starts with its key, so both react.";
    case "separate":
      return "They are never live on the same screen.";
    case "layered":
      if (shortcutTakesPrecedence(other)) {
        return `It takes the key ${shortcutConditionLabel(other, {}, usage.keys).toLowerCase()}.`;
      }
      if (shortcutTakesPrecedence(definition)) {
        const where = shortcutConditionLabel(other, {}, usage.keys).split(" · ")[0] ?? "";
        return where === "Everywhere"
          ? "Outside drawing it gets the key everywhere."
          : `Outside drawing it gets the key in ${where}.`;
      }
      return "The editor decides per keypress which one runs.";
  }
}

function ConflictPrompt({
  pending,
  onResolve,
}: {
  pending: PendingAssignment;
  onResolve: Props["onResolve"];
}) {
  const owner = pending.conflict.slot === "secondary" ? "an alternate for" : "used by";
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <span>
        {formatKeys(pending.combo)} is {owner} “{pending.conflict.label}”, and both would fire.
      </span>
      <span className="flex flex-wrap items-center gap-1">
        {pending.conflict.slot === "primary" && (
          <button type="button" className={linkClass} onClick={() => onResolve("replace")}>
            Replace
          </button>
        )}
        {pending.canSwap && (
          <button type="button" className={linkClass} onClick={() => onResolve("swap")}>
            Swap
          </button>
        )}
        <button type="button" className={linkClass} onClick={() => onResolve("assign")}>
          Assign anyway
        </button>
        <button
          type="button"
          className={cn(linkClass, "text-theme-secondary")}
          onClick={() => onResolve("cancel")}
        >
          Cancel
        </button>
      </span>
    </div>
  );
}

function UsageList({
  store,
  definition,
  usages,
  onJump,
}: {
  store: RendererStore;
  definition: ShortcutDefinition;
  usages: readonly ShortcutUsage[];
  onJump: Props["onJump"];
}) {
  if (usages.length === 0) {
    return <p className="m-0 text-xs text-theme-secondary">No other shortcut uses these keys.</p>;
  }
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
      {usages.map((usage) => {
        const blocking = usage.overlap === "conflict" || usage.overlap === "prefix";
        return (
          <li key={usage.actionId} className="flex flex-wrap items-baseline gap-x-2 text-xs">
            <span
              aria-hidden="true"
              className={cn(
                "size-1.5 shrink-0 translate-y-[-1px] rounded-full",
                blocking ? "bg-destructive" : "bg-theme-dim",
              )}
            />
            <button
              type="button"
              className="cursor-pointer font-medium text-foreground hover:text-accent-ink"
              onClick={() => onJump(usage.actionId)}
            >
              {usage.label}
            </button>
            <span className="font-mono text-[11px] text-theme-secondary">
              {formatKeys(usage.keys)}
            </span>
            <span className={blocking ? "text-destructive" : "text-theme-secondary"}>
              {usageExplanation(definition, usage)}
            </span>
            {usage.overlap === "conflict" && usage.slot === "primary" && (
              <button
                type="button"
                className={linkClass}
                onClick={() =>
                  applyShortcutOverrides(store, [{ actionId: usage.actionId, combo: null }])
                }
              >
                Remove theirs
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ConditionEditor({
  store,
  definition,
  conditions,
  keys,
}: {
  store: RendererStore;
  definition: ShortcutDefinition;
  conditions: ShortcutConditions;
  keys: string;
}) {
  if (!shortcutConditionEditable(definition)) {
    return (
      <p className="m-0 text-xs text-theme-secondary">
        {shortcutConditionLabel(definition, conditions, keys)}. Set by the surface it belongs to.
      </p>
    );
  }
  const reach = shortcutDefaultRoutes(definition);
  const routes = shortcutRoutes(definition, conditions);
  const condition = conditions[definition.id];
  const typing = shortcutWorksWhileTyping(definition, conditions, keys);
  const typingPossible = comboCanFireWhileTyping(keys);

  function toggleRoute(route: (typeof reach)[number]): void {
    const next = routes.includes(route)
      ? routes.filter((entry) => entry !== route)
      : [...routes, route];
    if (next.length === 0) {
      return;
    }
    setShortcutCondition(store, definition, { ...condition, routes: next });
  }

  return (
    <div className="flex flex-col gap-2.5">
      {reach.length > 1 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] text-theme-secondary">Fires on</span>
          <div role="group" aria-label="Screens" className="flex flex-wrap gap-1">
            {reach.map((route) => {
              const on = routes.includes(route);
              return (
                <button
                  key={route}
                  type="button"
                  aria-pressed={on}
                  disabled={on && routes.length === 1}
                  className={cn(
                    chipClass,
                    "border border-border disabled:cursor-default",
                    on
                      ? "border-accent-ink/50 bg-accent-ink/10 text-foreground"
                      : "text-theme-secondary hover:bg-theme-hover hover:text-foreground",
                  )}
                  onClick={() => toggleRoute(route)}
                >
                  {shortcutRouteLabel(route)}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <label className="flex cursor-pointer items-center gap-2.5 text-xs">
        <input
          type="checkbox"
          className={settingsToggleInput}
          checked={typing}
          disabled={!typingPossible}
          onChange={(event) =>
            setShortcutCondition(store, definition, {
              ...condition,
              whileTyping: event.currentTarget.checked,
            })
          }
        />
        <span className="flex flex-col">
          <span>Also while typing</span>
          <span className="text-[11px] text-theme-secondary">
            {typingPossible
              ? "Fires with the caret in a note or a text field."
              : "Needs Ctrl, Cmd or Alt, so plain keys keep typing."}
          </span>
        </span>
      </label>
      {condition && (
        <button
          type="button"
          className={cn(
            linkClass,
            "self-start px-0 text-theme-secondary hover:bg-transparent hover:text-foreground",
          )}
          onClick={() => setShortcutCondition(store, definition, null)}
        >
          Reset when it fires
        </button>
      )}
    </div>
  );
}

export function ShortcutRow({
  store,
  definition,
  storedOverrides,
  overrides,
  conditions,
  usages,
  expanded,
  pending,
  refusal,
  handleRef,
  onToggle,
  onRecord,
  onRecordingChange,
  onJump,
  onResolve,
}: Props) {
  const unbound = storedOverrides[definition.id] === null;
  const keys = unbound ? "" : effectiveShortcutKeys(definition, storedOverrides);
  const isDefault = isDefaultBinding(definition, storedOverrides);
  const shadowed = !unbound && shortcutShadowedByQuit(definition, keys, overrides);
  const summary = usageSummary(usages);
  const whenLabel = unbound ? "Unbound" : shortcutConditionLabel(definition, conditions, keys);
  const conditionChanged = conditions[definition.id] !== undefined;
  const panelId = `shortcut-panel-${definition.id}`;

  return (
    <>
      <SettingsRow
        label={definition.label}
        detail={shadowed ? settingsCopy.shortcuts.unboundWhileQuitUsesTheSame : null}
        notes={
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            className={cn(
              "-ml-1 cursor-pointer self-start rounded-[5px] px-1 text-left text-[11.5px] font-normal transition-colors duration-150",
              conditionChanged ? "text-accent-ink" : "text-theme-secondary",
              "hover:bg-theme-hover hover:text-foreground",
            )}
            onClick={onToggle}
          >
            {whenLabel}
          </button>
        }
        changed={!isDefault || conditionChanged}
        className={cn("min-h-10 py-[7px]", expanded && "border-b-0")}
      >
        <span className="flex shrink-0 items-center gap-1.5">
          {summary.conflicts > 0 && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={panelId}
              className={cn(
                chipClass,
                "bg-destructive/10 text-destructive hover:bg-destructive/15",
              )}
              onClick={onToggle}
            >
              {summary.conflicts === 1 ? "Conflict" : `${summary.conflicts} conflicts`}
            </button>
          )}
          {summary.conflicts === 0 && summary.shared > 0 && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={panelId}
              className={cn(chipClass, "bg-theme-hover text-theme-secondary hover:text-foreground")}
              onClick={onToggle}
            >
              Shared ×{summary.shared + 1}
            </button>
          )}
          <ShortcutRecorder
            value={keys}
            emptyLabel="Not set"
            isDefault={isDefault}
            aria-label={`Change shortcut for ${definition.label}`}
            handleRef={handleRef}
            onRecordingChange={onRecordingChange}
            onRecord={onRecord}
            onReset={() => clearShortcutOverride(store, definition.id)}
          />
        </span>
      </SettingsRow>
      {expanded && (
        <div
          id={panelId}
          className="mb-1 flex flex-col gap-4 border-b border-theme-divider/85 pt-1 pb-4 pl-3"
        >
          {refusal && (
            <p
              role="alert"
              className="m-0 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {refusal}
            </p>
          )}
          {pending && <ConflictPrompt pending={pending} onResolve={onResolve} />}
          {definition.description && (
            <p className="m-0 max-w-[560px] text-xs text-theme-secondary">
              {definition.description}
            </p>
          )}
          <section className="flex flex-col gap-2" aria-label="Same keys">
            <h4 className="m-0 text-[11px] font-medium text-theme-secondary">Same keys</h4>
            <UsageList store={store} definition={definition} usages={usages} onJump={onJump} />
          </section>
          <section className="flex flex-col gap-2" aria-label="When it fires">
            <h4 className="m-0 text-[11px] font-medium text-theme-secondary">When it fires</h4>
            <ConditionEditor
              store={store}
              definition={definition}
              conditions={conditions}
              keys={keys}
            />
          </section>
          <section className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {definition.secondaryKeys && (
              <span className="text-theme-secondary">
                Alternate{" "}
                <span className="font-mono text-[11px]">
                  {formatKeys(definition.secondaryKeys)}
                </span>
              </span>
            )}
            {unbound ? (
              <button
                type="button"
                className={linkClass}
                onClick={() => clearShortcutOverride(store, definition.id)}
              >
                Restore default
              </button>
            ) : (
              <button
                type="button"
                className={cn(linkClass, "text-destructive hover:bg-destructive/10")}
                onClick={() =>
                  applyShortcutOverrides(store, [{ actionId: definition.id, combo: null }])
                }
              >
                Remove shortcut
              </button>
            )}
          </section>
        </div>
      )}
    </>
  );
}
