import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from "react";
import {
  createCalendarOperation,
  deleteCalendarOperation,
  recolorCalendarOperation,
  renameCalendarOperation,
} from "@skriuw/renderer-core/calendar/editing";
import { importOperations } from "@skriuw/renderer-core/calendar/import";
import type {
  CalendarColor,
  CalendarConnection,
  CalendarRecord,
} from "@skriuw/renderer-core/contracts/workspace";
import { todayKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import {
  caldavCalendarConnect,
  googleCalendarConnect,
  googleCalendarConnections,
  googleCalendarDisconnect,
  googleCalendarSync,
  readCalendarFile,
  saveTextFile,
  writeCalendarFile,
} from "@/platform/runtime/commands";
import { openExternalUrl } from "@/platform/runtime/external-links";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import {
  CheckIcon,
  DownloadIcon,
  LinkIcon,
  LockIcon,
  PaletteIcon,
  PencilIcon,
  PlusIcon,
  RefreshIcon,
  Trash2Icon,
  UnlinkIcon,
  UploadIcon,
} from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import { showToast } from "@/shared/ui/toast";
import { commitOperations } from "@/store/commit";
import { updateSettings } from "@/store/settings";
import { calendarDefaultId } from "@/features/settings/settings-model";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { CALENDAR_COLORS, dotClass } from "./colors";
import { requestCalendarPanel } from "./panel-controller";
import { calendarRanges, deviceZone, useRangeCalendars } from "./ranges";

const FOCUS_SYNC_MS = 60_000;

const textButton =
  "cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-0.5 text-[11.5px] text-theme-secondary transition-colors duration-75 hover:bg-theme-hover hover:text-foreground disabled:cursor-default disabled:opacity-50";

const iconButton =
  "flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary transition-colors duration-75 hover:bg-theme-hover hover:text-foreground focus-visible:text-foreground disabled:cursor-default disabled:opacity-50";

const actionRow =
  "flex h-7 w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-1.5 text-left text-[12.5px] text-theme-secondary transition-colors duration-75 hover:bg-theme-hover hover:text-foreground focus-visible:text-foreground disabled:cursor-default disabled:opacity-50";

function syncedText(connection: CalendarConnection): string {
  if (connection.lastError) return connection.lastError;
  if (connection.lastSyncedAt === null) return "Not synced yet";
  const minutes = Math.round((Date.now() - connection.lastSyncedAt) / 60_000);
  if (minutes < 1) return "Synced just now";
  if (minutes < 60) return `Synced ${minutes} min ago`;
  return `Synced at ${new Date(connection.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function sameConnections(
  left: readonly CalendarConnection[],
  right: readonly CalendarConnection[],
): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!;
    const b = right[i]!;
    if (
      a.id !== b.id ||
      a.account !== b.account ||
      a.lastSyncedAt !== b.lastSyncedAt ||
      a.lastError !== b.lastError
    ) {
      return false;
    }
  }
  return true;
}

function selectDefaultCalendar(state: RendererState): string | null {
  return calendarDefaultId(state.settings);
}

function CalendarRows({
  calendars,
  renamingId,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onExport,
  defaultId,
}: {
  calendars: readonly CalendarRecord[];
  defaultId: string | null;
  renamingId: string | null;
  renameValue: string;
  onRenameChange: (value: string) => void;
  onRenameCommit: (calendar: CalendarRecord) => void;
  onRenameCancel: () => void;
  onExport?: (calendar: CalendarRecord) => void;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
      {calendars.map((calendar) => (
        <li
          key={calendar.id}
          data-calendar-id={calendar.id}
          className="group flex h-7 min-w-0 items-center gap-2.5 rounded-md px-1.5 text-[12.5px] transition-colors duration-75 hover:bg-theme-hover/60"
        >
          <span className={cn("size-2.5 shrink-0 rounded-full", dotClass(calendar.color))} />
          {renamingId === calendar.id ? (
            <input
              autoFocus
              aria-label="Calendar name"
              value={renameValue}
              onChange={(event) => onRenameChange(event.target.value)}
              onBlur={() => onRenameCommit(calendar)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onRenameCommit(calendar);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  onRenameCancel();
                }
              }}
              className="h-6 min-w-0 flex-1 rounded border border-border bg-theme-editor px-1.5 text-[12.5px] text-foreground outline-none focus-visible:border-foreground/50"
            />
          ) : (
            <span className="min-w-0 flex-1 truncate">{calendar.name}</span>
          )}
          {calendar.access === "reader" ? (
            <span
              role="img"
              aria-label="Read-only"
              title="Read-only"
              className="flex shrink-0 text-theme-secondary/70"
            >
              <LockIcon size={11} />
            </span>
          ) : calendar.id === defaultId ? (
            <span className="shrink-0 text-[11px] text-theme-secondary">new events</span>
          ) : null}
          {onExport && renamingId !== calendar.id ? (
            <button
              type="button"
              aria-label={`Export ${calendar.name} as .ics`}
              onClick={() => onExport(calendar)}
              className={cn(
                textButton,
                "pointer-fine:opacity-0 transition-opacity duration-75 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100",
              )}
            >
              Export
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

const IMPORT_COLORS: readonly CalendarColor[] = [
  "teal",
  "purple",
  "orange",
  "green",
  "pink",
  "amber",
];

function newId(): string {
  return crypto.randomUUID().replaceAll("-", "");
}

const APPLE_PASSWORDS_URL = "https://account.apple.com/account/manage/section/security";

function ConnectRow({
  label,
  waiting,
  disabled,
  onClick,
}: {
  label: string;
  waiting: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={actionRow} disabled={disabled} onClick={onClick}>
      <LinkIcon size={13} className="shrink-0" />
      <span className="truncate">
        {waiting
          ? isBrowserRuntime()
            ? "Waiting for sign-in…"
            : "Waiting in your browser…"
          : label}
      </span>
    </button>
  );
}

function AppleConnectForm({
  busy,
  onCancel,
  onConnect,
}: {
  busy: boolean;
  onCancel: () => void;
  onConnect: (account: string, password: string) => void;
}) {
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  const field =
    "h-7 w-full rounded-md border border-border bg-theme-editor px-2 text-[12.5px] text-foreground outline-none focus-visible:border-foreground/50";
  return (
    <form
      className="flex flex-col gap-1.5 rounded-md bg-theme-hover/60 px-1.5 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) onConnect(account, password);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <input
        autoFocus
        type="email"
        autoComplete="username"
        placeholder="Apple ID"
        aria-label="Apple ID"
        value={account}
        onChange={(event) => setAccount(event.target.value)}
        className={field}
      />
      <input
        type="password"
        autoComplete="off"
        placeholder="App-specific password"
        aria-label="App-specific password"
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className={field}
      />
      <p className="m-0 text-[11px] leading-snug text-theme-secondary">
        Apple asks for a separate password for Skriuw.{" "}
        <button
          type="button"
          className="text-foreground underline underline-offset-2"
          onClick={() => void openExternalUrl(APPLE_PASSWORDS_URL)}
        >
          Make one at account.apple.com
        </button>
        , under Sign-In and Security, App-Specific Passwords.
      </p>
      <div className="flex gap-1">
        <button
          type="submit"
          className={textButton}
          disabled={busy || account.trim() === "" || password.trim() === ""}
        >
          {busy ? "Connecting…" : "Connect"}
        </button>
        <button type="button" className={textButton} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function useConnections(): [readonly CalendarConnection[], () => void] {
  const [connections, setConnections] = useState<readonly CalendarConnection[]>([]);
  const version = useSyncExternalStore(calendarRanges.subscribe, calendarRanges.version);
  const reload = useCallback(() => {
    googleCalendarConnections().then(
      (next) => setConnections((current) => (sameConnections(current, next) ? current : next)),
      (error: unknown) => console.error("calendar connections could not load", error),
    );
  }, []);
  useEffect(reload, [reload, version]);
  return [connections, reload];
}

/**
 * @name CalendarList
 * @description The calendars of this workspace and the connected Google,
 * Outlook and Apple accounts, with context menus, local calendar
 * creation/renaming/recoloring, .ics import/export, and account sync.
 * @example <CalendarList store={store} />
 */
export const CalendarList = memo(function CalendarList({ store }: { store: RendererStore }) {
  const calendars = useRangeCalendars();
  const [connections, reload] = useConnections();
  const defaultId = useRendererSelector(store, selectDefaultCalendar);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [menuCalendarId, setMenuCalendarId] = useState<string | null>(null);
  const [appleOpen, setAppleOpen] = useState(false);

  useEffect(() => {
    if (connections.length === 0) return;
    let last = 0;
    function onFocus(): void {
      if (Date.now() - last < FOCUS_SYNC_MS) return;
      last = Date.now();
      void googleCalendarSync(true).then(reload, () => reload());
    }
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [connections.length, reload]);

  async function act(key: string, work: () => Promise<unknown>, failure: string): Promise<void> {
    setBusy(key);
    try {
      await work();
    } catch (error) {
      const reason =
        error !== null && typeof error === "object" && "message" in error
          ? String(error.message)
          : String(error);
      showToast({ message: `${failure}: ${reason}` });
    } finally {
      setBusy(null);
      setConfirming(null);
      reload();
      calendarRanges.invalidate();
    }
  }

  const local = calendars.filter((calendar) => calendar.kind === "local");
  const fileInput = useRef<HTMLInputElement>(null);

  function importFile(file: File): void {
    void act(
      "import",
      async () => {
        const events = await readCalendarFile(await file.text());
        if (events.length === 0) throw new Error("the file has no events");
        const color = IMPORT_COLORS[calendars.length % IMPORT_COLORS.length] ?? "teal";
        await commitOperations(
          store,
          importOperations(
            newId(),
            file.name.replace(/\.ics$/i, ""),
            events,
            deviceZone(),
            color,
            Date.now(),
          ),
        );
        showToast({ message: `Imported ${events.length} events from ${file.name}.` });
      },
      "The file was not imported",
    );
  }

  function exportCalendar(calendar: CalendarRecord): void {
    void act(
      calendar.id,
      async () => {
        const text = await writeCalendarFile(calendar.id, calendar.name);
        await saveTextFile("Export calendar", `${calendar.name}.ics`, "ics", text);
      },
      "The calendar was not exported",
    );
  }

  function commitCreateCalendar(): void {
    const trimmed = newName.trim();
    setCreating(false);
    setNewName("");
    if (!trimmed) return;
    const color = IMPORT_COLORS[calendars.length % IMPORT_COLORS.length] ?? "teal";
    void act(
      "create-calendar",
      () =>
        commitOperations(store, [
          createCalendarOperation(newId(), trimmed, color, deviceZone(), Date.now()),
        ]),
      "The calendar was not created",
    );
  }

  function startRename(calendar: CalendarRecord): void {
    setRenamingId(calendar.id);
    setRenameValue(calendar.name);
  }

  function commitRename(calendar: CalendarRecord): void {
    const trimmed = renameValue.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === calendar.name) return;
    void act(
      calendar.id,
      () => commitOperations(store, [renameCalendarOperation(calendar.id, trimmed, Date.now())]),
      "The calendar was not renamed",
    );
  }

  function recolorCalendar(calendar: CalendarRecord, color: CalendarColor): void {
    if (calendar.color === color) return;
    void act(
      calendar.id,
      () => commitOperations(store, [recolorCalendarOperation(calendar.id, color, Date.now())]),
      "The calendar color was not changed",
    );
  }

  function removeCalendar(calendar: CalendarRecord): void {
    void act(
      calendar.id,
      () => commitOperations(store, [deleteCalendarOperation(calendar.id, Date.now())]),
      "The calendar was not deleted",
    );
  }

  function handleContextMenu(event: MouseEvent<HTMLElement>): void {
    const id =
      (event.target as HTMLElement).closest<HTMLElement>("[data-calendar-id]")?.dataset
        .calendarId ?? null;
    setMenuCalendarId(id);
  }

  const menuCalendar = menuCalendarId
    ? (calendars.find((calendar) => calendar.id === menuCalendarId) ?? null)
    : null;

  return (
    <ContextMenu
      onOpenChange={(open) => {
        if (!open) setMenuCalendarId(null);
      }}
    >
      <ContextMenuTrigger asChild>
        <section
          aria-label="Calendars"
          onContextMenu={handleContextMenu}
          className="flex flex-1 flex-col gap-3 border-t border-sidebar-border p-3"
        >
          <div className="flex items-center justify-between gap-1 pl-1.5">
            <h2 className="m-0 text-[11.5px] font-[560] text-theme-secondary">Calendars</h2>
            <button
              type="button"
              aria-label="New calendar"
              onClick={() => {
                setCreating(true);
                setNewName("");
              }}
              className="flex size-5 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary transition-colors duration-75 hover:bg-theme-hover hover:text-foreground"
            >
              <PlusIcon size={12} />
            </button>
          </div>
          {local.length > 0 ? (
            <CalendarRows
              calendars={local}
              renamingId={renamingId}
              renameValue={renameValue}
              onRenameChange={setRenameValue}
              onRenameCommit={commitRename}
              onRenameCancel={() => setRenamingId(null)}
              onExport={exportCalendar}
              defaultId={defaultId}
            />
          ) : null}
          {creating ? (
            <input
              autoFocus
              aria-label="New calendar name"
              placeholder="Calendar name"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              onBlur={commitCreateCalendar}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  commitCreateCalendar();
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  setCreating(false);
                  setNewName("");
                }
              }}
              className="h-7 w-full rounded-md border border-border bg-theme-editor px-2 text-[12.5px] text-foreground outline-none focus-visible:border-foreground/50"
            />
          ) : null}
          {connections.map((connection) => (
            <div key={connection.id} className="flex flex-col gap-0.5">
              {confirming === connection.id ? (
                <div
                  className="flex flex-col gap-1.5 rounded-md bg-theme-hover/60 px-1.5 py-1.5"
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setConfirming(null);
                    }
                  }}
                >
                  <p className="m-0 text-[12px] text-foreground">
                    Disconnect {connection.account}? Its events are removed from this device.
                  </p>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      autoFocus
                      className={cn(textButton, "text-destructive hover:text-destructive")}
                      disabled={busy !== null}
                      onClick={() =>
                        void act(
                          connection.id,
                          () => googleCalendarDisconnect(connection.id),
                          "The calendar did not disconnect",
                        )
                      }
                    >
                      {busy === connection.id ? "Disconnecting…" : "Disconnect"}
                    </button>
                    <button
                      type="button"
                      className={textButton}
                      onClick={() => setConfirming(null)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex h-6 min-w-0 items-center gap-0.5 pl-1.5">
                  <span
                    title={connection.account}
                    className="min-w-0 flex-1 truncate text-[11.5px] text-theme-secondary"
                  >
                    {connection.account}
                  </span>
                  <button
                    type="button"
                    aria-label={`Sync now. ${syncedText(connection)}`}
                    title={`Sync now. ${syncedText(connection)}`}
                    className={iconButton}
                    disabled={busy !== null}
                    onClick={() =>
                      void act(
                        connection.id,
                        () => googleCalendarSync(),
                        "The calendar did not sync",
                      )
                    }
                  >
                    <RefreshIcon
                      size={12}
                      className={cn(busy === connection.id && "animate-spin")}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={`Disconnect ${connection.account}`}
                    title="Disconnect"
                    className={iconButton}
                    disabled={busy !== null}
                    onClick={() => setConfirming(connection.id)}
                  >
                    <UnlinkIcon size={12} />
                  </button>
                </div>
              )}
              <CalendarRows
                calendars={calendars.filter((calendar) => calendar.connectionId === connection.id)}
                renamingId={renamingId}
                renameValue={renameValue}
                onRenameChange={setRenameValue}
                onRenameCommit={commitRename}
                onRenameCancel={() => setRenamingId(null)}
                defaultId={defaultId}
              />
              {connection.lastError ? (
                <p className="m-0 px-1.5 text-[11px] text-destructive">{connection.lastError}</p>
              ) : null}
            </div>
          ))}
          <div className="mt-1 flex flex-col gap-0.5 border-t border-sidebar-border pt-2">
            <input
              ref={fileInput}
              type="file"
              accept=".ics,text/calendar"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) importFile(file);
              }}
            />
            <button
              type="button"
              className={actionRow}
              disabled={busy !== null}
              onClick={() => fileInput.current?.click()}
            >
              <UploadIcon size={13} className="shrink-0" />
              <span className="truncate">
                {busy === "import" ? "Importing…" : "Import .ics file"}
              </span>
            </button>
            <ConnectRow
              label="Connect Google Calendar"
              waiting={busy === "connect-google"}
              disabled={busy !== null}
              onClick={() =>
                void act(
                  "connect-google",
                  () => googleCalendarConnect("google"),
                  "Google Calendar did not connect",
                )
              }
            />
            <ConnectRow
              label="Connect Outlook"
              waiting={busy === "connect-outlook"}
              disabled={busy !== null}
              onClick={() =>
                void act(
                  "connect-outlook",
                  () => googleCalendarConnect("outlook"),
                  "Outlook did not connect",
                )
              }
            />
            {isBrowserRuntime() ? null : appleOpen ? (
              <AppleConnectForm
                busy={busy === "connect-apple"}
                onCancel={() => setAppleOpen(false)}
                onConnect={(account, password) =>
                  void act(
                    "connect-apple",
                    async () => {
                      await caldavCalendarConnect(account, password);
                      setAppleOpen(false);
                    },
                    "Apple Calendar did not connect",
                  )
                }
              />
            ) : (
              <ConnectRow
                label="Connect Apple Calendar"
                waiting={false}
                disabled={busy !== null}
                onClick={() => setAppleOpen(true)}
              />
            )}
          </div>
        </section>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        {menuCalendar ? (
          <>
            <ContextMenuLabel className="max-w-52 truncate">{menuCalendar.name}</ContextMenuLabel>
            {menuCalendar.access !== "reader" ? (
              <ContextMenuItem
                onClick={() =>
                  requestCalendarPanel({
                    kind: "new",
                    day: todayKey(),
                    hour: 9,
                    startMinute: 9 * 60,
                    endMinute: 10 * 60,
                    calendarId: menuCalendar.id,
                  })
                }
                className="gap-2"
              >
                <PlusIcon className="h-4 w-4" />
                New event in {menuCalendar.name}
              </ContextMenuItem>
            ) : null}
            {menuCalendar.access !== "reader" ? (
              <ContextMenuItem
                onClick={() =>
                  updateSettings(store, {
                    ...store.getState().settings,
                    calendarDefaultId: menuCalendar.id,
                  })
                }
                className="gap-2"
              >
                <CheckIcon
                  className={cn("h-4 w-4", menuCalendar.id !== defaultId && "invisible")}
                />
                Use for new events
              </ContextMenuItem>
            ) : null}
            {menuCalendar.kind === "local" ? (
              <>
                <ContextMenuItem onClick={() => startRename(menuCalendar)} className="gap-2">
                  <PencilIcon className="h-4 w-4" />
                  Rename
                </ContextMenuItem>
                <ContextMenuSub>
                  <ContextMenuSubTrigger className="gap-2">
                    <PaletteIcon className="h-4 w-4" />
                    Color
                  </ContextMenuSubTrigger>
                  <ContextMenuSubContent className="min-w-36">
                    {CALENDAR_COLORS.map((color) => (
                      <ContextMenuItem
                        key={color.value}
                        onClick={() => recolorCalendar(menuCalendar, color.value)}
                        className="gap-2"
                      >
                        <span className={cn("size-2.5 rounded-full", dotClass(color.value))} />
                        <span className="flex-1">{color.label}</span>
                        {menuCalendar.color === color.value ? (
                          <CheckIcon className="h-3.5 w-3.5" />
                        ) : null}
                      </ContextMenuItem>
                    ))}
                  </ContextMenuSubContent>
                </ContextMenuSub>
                <ContextMenuItem onClick={() => exportCalendar(menuCalendar)} className="gap-2">
                  <DownloadIcon className="h-4 w-4" />
                  Export as .ics
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onClick={() => removeCalendar(menuCalendar)}
                  className="gap-2 text-destructive focus:text-destructive"
                >
                  <Trash2Icon className="h-4 w-4" />
                  Delete calendar
                </ContextMenuItem>
              </>
            ) : (
              <ContextMenuItem
                onClick={() =>
                  void act(
                    menuCalendar.connectionId ?? "sync",
                    () => googleCalendarSync(),
                    "The calendar did not sync",
                  )
                }
                className="gap-2"
              >
                <RefreshIcon className="h-4 w-4" />
                Sync now
              </ContextMenuItem>
            )}
          </>
        ) : (
          <>
            <ContextMenuItem
              onClick={() => {
                setCreating(true);
                setNewName("");
              }}
              className="gap-2"
            >
              <PlusIcon className="h-4 w-4" />
              New calendar
            </ContextMenuItem>
            <ContextMenuItem onClick={() => fileInput.current?.click()} className="gap-2">
              <UploadIcon className="h-4 w-4" />
              Import .ics file
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
});
