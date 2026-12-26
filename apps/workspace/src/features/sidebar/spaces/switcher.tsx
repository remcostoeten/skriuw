import { useT } from "@/shared/i18n/use-t";
import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { activeSpaceId, spaceIds } from "@skriuw/renderer-core/store/tree-view";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { SPACE_INDEX_ACTION_IDS } from "@/commands/definitions";
import { useShortcutHints } from "@/commands/hints";
import {
  ChevronDownIcon,
  FolderIcon,
  FolderOpenIcon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
} from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { selectNoteTotal, selectSpaceNoteCounts } from "../tree/note-counts";
import { renameNode } from "../tree/operations";
import { NewSpacePanel } from "./new-space-panel";
import { openSpace, turnSpaceIntoFolder } from "./operations";
import type { SpacePanel } from "./request";
import { SpaceTile } from "./space-tile";

type Props = {
  store: RendererStore;
  panel: SpacePanel | null;
  onPanelChange: (panel: SpacePanel | null) => void;
  onOpened: () => void;
};

const SWITCHER_SHORTCUT_IDS = [
  "openSpaceSwitcher",
  "createSpace",
  ...SPACE_INDEX_ACTION_IDS,
] as const;

const triggerClass =
  "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-[13px] font-semibold tracking-[-0.01em] text-foreground outline-none hover:bg-muted focus-visible:bg-foreground/[0.16] data-[state=open]:bg-muted pointer-coarse:h-11";

export function SpaceSwitcher({ store, panel, onPanelChange, onOpened }: Props) {
  const t = useT();
  const spaces = useRendererSelector(store, spaceIds);
  const spaceId = useRendererSelector(store, activeSpaceId);
  const total = useRendererSelector(store, selectNoteTotal);
  const counts = useRendererSelector(store, selectSpaceNoteCounts);
  const nodes = useRendererSelector(store, selectNodes);
  const hints = useShortcutHints(store, SWITCHER_SHORTCUT_IDS);
  const [renaming, setRenaming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const keepsFocusRef = useRef(false);
  const title = spaceId === null ? t("sidebar.allNotes") : (nodes.get(spaceId)?.title ?? "");
  const count = spaceId === null ? total : (counts.get(spaceId) ?? 0);

  function choose(id: string | null): void {
    keepsFocusRef.current = true;
    openSpace(store, id);
    onOpened();
  }

  return (
    <div className="relative flex shrink-0 items-center gap-0.5 px-1.5 pt-1.5 pb-0.5">
      {renaming && spaceId !== null ? (
        <div className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md bg-muted px-2 pointer-coarse:h-11">
          <SpaceTile store={store} spaceId={spaceId} />
          <SpaceTitleInput
            title={title}
            onSubmit={(next) => {
              renameNode(store, spaceId, next);
              setRenaming(false);
            }}
            onCancel={() => setRenaming(false)}
            onDone={() => requestAnimationFrame(() => triggerRef.current?.focus())}
          />
        </div>
      ) : (
        <DropdownMenu
          open={panel === "switch"}
          onOpenChange={(open) => onPanelChange(open ? "switch" : null)}
        >
          <Tooltip
            label={t("sidebar.switchSpace")}
            side="bottom"
            shortcut={hints.openSpaceSwitcher}
          >
            <DropdownMenuTrigger
              ref={triggerRef}
              className={cn(triggerClass, panel === "create" && "bg-muted")}
              aria-label={t("sidebar.spaceNamed", { title })}
            >
              {spaceId === null ? (
                <AllNotesIcon />
              ) : (
                <SpaceTile store={store} spaceId={spaceId} className="bg-foreground/20" />
              )}
              <span className="min-w-0 truncate select-none">{title}</span>
              <span className="text-[11px] font-normal tabular-nums text-theme-dim">{count}</span>
              <ChevronDownIcon size={12} className="ml-auto shrink-0 text-theme-dim" />
            </DropdownMenuTrigger>
          </Tooltip>
          <DropdownMenuContent
            align="start"
            sideOffset={4}
            className="max-h-[60dvh] w-62 overflow-y-auto"
            onCloseAutoFocus={(event) => {
              if (keepsFocusRef.current) {
                event.preventDefault();
                keepsFocusRef.current = false;
              }
            }}
          >
            <DropdownMenuItem
              onSelect={() => choose(null)}
              aria-current={spaceId === null ? "true" : undefined}
              className="aria-[current=true]:text-foreground"
            >
              <AllNotesIcon />
              <SpaceLabel title={t("sidebar.allNotes")} count={total} />
              {hints.openSpace0 && <DropdownMenuShortcut keys={hints.openSpace0} />}
            </DropdownMenuItem>
            {spaces.map((id, index) => {
              const action = SPACE_INDEX_ACTION_IDS[index + 1];
              const hint = action === undefined ? undefined : hints[action];
              return (
                <DropdownMenuItem
                  key={id}
                  onSelect={() => choose(id)}
                  aria-current={id === spaceId ? "true" : undefined}
                  className="aria-[current=true]:text-foreground"
                >
                  <SpaceTile store={store} spaceId={id} />
                  <SpaceLabel title={nodes.get(id)?.title ?? ""} count={counts.get(id) ?? 0} />
                  {hint && <DropdownMenuShortcut keys={hint} />}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                keepsFocusRef.current = true;
                requestAnimationFrame(() => onPanelChange("create"));
              }}
            >
              <span className="grid size-[18px] shrink-0 place-items-center">
                <PlusIcon size={14} />
              </span>
              {t("sidebar.newSpace")}
              {hints.createSpace && <DropdownMenuShortcut keys={hints.createSpace} />}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {spaceId !== null && !renaming && (
        <SpaceActions
          onRename={() => setRenaming(true)}
          onTurnIntoFolder={() => turnSpaceIntoFolder(store, spaceId)}
        />
      )}
      {panel === "create" && (
        <NewSpacePanel
          store={store}
          onClose={(restoreFocus) => {
            onPanelChange(null);
            if (restoreFocus) {
              triggerRef.current?.focus();
            } else {
              onOpened();
            }
          }}
        />
      )}
    </div>
  );
}

function selectNodes(state: RendererState) {
  return state.nodes;
}

function AllNotesIcon() {
  return (
    <span className="grid size-[18px] shrink-0 place-items-center text-muted-foreground">
      <FolderOpenIcon size={16} />
    </span>
  );
}

type SpaceLabelProps = { title: string; count: number };

function SpaceLabel({ title, count }: SpaceLabelProps) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className="truncate">{title}</span>
      <span className="text-[11px] tabular-nums text-theme-dim">{count}</span>
    </span>
  );
}

type SpaceActionsProps = { onRename: () => void; onTurnIntoFolder: () => void };

function SpaceActions({ onRename, onTurnIntoFolder }: SpaceActionsProps) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const actionRef = useRef<(() => void) | null>(null);
  const actions = useMemo(
    () =>
      new Map([
        ["r", onRename],
        ["s", onTurnIntoFolder],
      ]),
    [onRename, onTurnIntoFolder],
  );

  function onKeyDown(event: KeyboardEvent): void {
    const action = actions.get(event.key.toLowerCase());
    if (!action || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      return;
    }
    event.preventDefault();
    actionRef.current = action;
    setOpen(false);
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <Tooltip label={t("sidebar.spaceActions")} side="bottom">
        <DropdownMenuTrigger
          aria-label={t("sidebar.spaceActions")}
          className="grid size-7 shrink-0 place-items-center rounded-md text-sidebar-foreground/55 outline-none hover:bg-muted hover:text-foreground focus-visible:bg-foreground/[0.16] focus-visible:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground pointer-coarse:size-11"
        >
          <MoreHorizontalIcon size={14} />
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent
        align="end"
        sideOffset={4}
        className="w-48"
        onKeyDown={onKeyDown}
        onCloseAutoFocus={(event) => {
          const action = actionRef.current;
          actionRef.current = null;
          if (action) {
            event.preventDefault();
            action();
          }
        }}
      >
        <DropdownMenuItem onSelect={() => (actionRef.current = onRename)}>
          <PencilIcon size={16} />
          {t("sidebar.rename")}
          <DropdownMenuShortcut keys="R" />
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => (actionRef.current = onTurnIntoFolder)}>
          <FolderIcon size={16} />
          {t("sidebar.turnIntoFolder")}
          <DropdownMenuShortcut keys="S" />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type SpaceTitleInputProps = {
  title: string;
  onSubmit: (title: string) => void;
  onCancel: () => void;
  onDone: () => void;
};

function SpaceTitleInput({ title, onSubmit, onCancel, onDone }: SpaceTitleInputProps) {
  const t = useT();
  const inputRef = useRef<HTMLInputElement>(null);
  const settledRef = useRef(false);

  useEffect(() => inputRef.current?.select(), []);

  function settle(action: () => void, restoreFocus: boolean): void {
    if (settledRef.current) {
      return;
    }
    settledRef.current = true;
    action();
    if (restoreFocus) {
      onDone();
    }
  }

  return (
    <input
      ref={inputRef}
      type="text"
      aria-label={t("sidebar.renameNamed", { title })}
      defaultValue={title}
      autoComplete="off"
      spellCheck={false}
      onBlur={(event) => {
        const { value } = event.currentTarget;
        settle(() => onSubmit(value), false);
      }}
      onKeyDown={(event) => {
        const { value } = event.currentTarget;
        if (event.key === "Enter") {
          event.preventDefault();
          settle(() => onSubmit(value), true);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          settle(onCancel, true);
        }
        event.stopPropagation();
      }}
      className="min-w-0 flex-1 bg-transparent text-[13px] font-semibold tracking-[-0.01em] text-foreground outline-none"
    />
  );
}
