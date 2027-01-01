import {
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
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
  icsCalendarConnect,
  readCalendarFile,
  saveTextFile,
  writeCalendarFile,
} from "@/platform/runtime/commands";
import { openExternalUrl } from "@/platform/runtime/external-links";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import {
  CalendarDaysIcon,
  CalendarIcon,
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
import { cn } from "@skriuw/shared/helpers/cn";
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
import { formatLocale } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { commitOperations } from "@/store/commit";
import { updateSettings } from "@/store/settings";
import { calendarDefaultId } from "@/features/settings/settings-model";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { CALENDAR_COLORS, dotClass, inkClass } from "./colors";
import { requestCalendarPanel } from "./panel-controller";
import { pastedLink } from "./pasted-link";
import { calendarRanges, deviceZone, useRangeCalendars } from "./ranges";
import { setCalendarHidden, setHiddenCalendars, useHiddenCalendars } from "./visibility";

const FOCUS_SYNC_MS = 60_000;

const textButton =
  "cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-0.5 text-[11.5px] text-theme-secondary transition-colors duration-75 hover:bg-theme-hover hover:text-foreground disabled:cursor-default disabled:opacity-50";

const iconButton =
  "flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-theme-secondary transition-colors duration-75 hover:bg-theme-hover hover:text-foreground focus-visible:text-foreground disabled:cursor-default disabled:opacity-50";

const actionRow =
  "flex h-7 w-full cursor-pointer items-center gap-2.5 rounded-md border-0 bg-transparent px-1.5 text-left text-[12.5px] text-theme-secondary transition-colors duration-75 hover:bg-theme-hover hover:text-foreground focus-visible:text-foreground disabled:cursor-default disabled:opacity-50";

function syncedText(connection: CalendarConnection): string {
  if (connection.lastError) return connection.lastError;
  if (connection.lastSyncedAt === null) return t("calendar.notSynced");
  const minutes = Math.round((Date.now() - connection.lastSyncedAt) / 60_000);
  if (minutes < 1) return t("calendar.syncedNow");
  if (minutes < 60) return t("calendar.syncedMinutes", { count: minutes });
  const time = new Date(connection.lastSyncedAt).toLocaleTimeString(formatLocale(), {
    hour: "2-digit",
    minute: "2-digit",
  });
  return t("calendar.syncedAt", { time });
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

function VisibilityDot({ color, hidden }: { color: CalendarColor; hidden: boolean }) {
  return (
    <span
      className={cn(
        "size-2.5 shrink-0 rounded-full border-[1.5px] border-current",
        hidden ? "text-foreground" : cn("bg-current", inkClass(color)),
      )}
    />
  );
}

function CalendarVisibilityItems({
  store,
  calendar,
  calendars,
}: {
  store: RendererStore;
  calendar: CalendarRecord;
  calendars: readonly CalendarRecord[];
}) {
  const t = useT();
  const hiddenIds = useHiddenCalendars(store);
  const hidden = hiddenIds.has(calendar.id);
  const others = calendars.filter((other) => other.id !== calendar.id);

  return (
    <>
      <ContextMenuItem
        onClick={() => setCalendarHidden(store, calendar.id, !hidden)}
        className="gap-2"
      >
        <span className="flex size-4 items-center justify-center">
          <VisibilityDot color={calendar.color} hidden={!hidden} />
        </span>
        {hidden ? t("calendar.show") : t("calendar.hide")}
      </ContextMenuItem>
      {others.some((other) => !hiddenIds.has(other.id)) ? (
        <ContextMenuItem
          onClick={() =>
            setHiddenCalendars(
              store,
              others.map((other) => other.id),
            )
          }
          className="gap-2"
        >
          <CalendarIcon className="h-4 w-4" />
          {t("calendar.showOnly")}
        </ContextMenuItem>
      ) : null}
      {others.some((other) => hiddenIds.has(other.id)) ? (
        <ContextMenuItem onClick={() => setHiddenCalendars(store, [])} className="gap-2">
          <CalendarDaysIcon className="h-4 w-4" />
          {t("calendar.showAll")}
        </ContextMenuItem>
      ) : null}
      <ContextMenuSeparator />
    </>
  );
}

function CalendarRows({
  store,
  calendars,
  renamingId,
  renameValue,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  onExport,
  defaultId,
}: {
  store: RendererStore;
  calendars: readonly CalendarRecord[];
  defaultId: string | null;
  renamingId: string | null;
  renameValue: string;
  onRenameChange: (value: string) => void;
  onRenameCommit: (calendar: CalendarRecord) => void;
  onRenameCancel: () => void;
  onExport?: (calendar: CalendarRecord) => void;
}) {
  const t = useT();
  const hiddenIds = useHiddenCalendars(store);
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
      {calendars.map((calendar) => (
        <li
          key={calendar.id}
          data-calendar-id={calendar.id}
          className="group flex h-7 min-w-0 items-center gap-2.5 rounded-md px-1.5 text-[12.5px] transition-colors duration-75 hover:bg-theme-hover/60 pointer-coarse:h-11"
        >
          <button
            type="button"
            role="checkbox"
            aria-checked={!hiddenIds.has(calendar.id)}
            aria-label={t("calendar.showNamed", { name: calendar.name })}
            title={hiddenIds.has(calendar.id) ? t("calendar.show") : t("calendar.hide")}
            onClick={() => setCalendarHidden(store, calendar.id, !hiddenIds.has(calendar.id))}
            className="-mx-[7px] flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 hover:bg-theme-active focus-visible:bg-theme-active pointer-coarse:-mx-[17px] pointer-coarse:size-11"
          >
            <VisibilityDot color={calendar.color} hidden={hiddenIds.has(calendar.id)} />
          </button>
          {renamingId === calendar.id ? (
            <input
              autoFocus
              aria-label={t("calendar.calendarName")}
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
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                hiddenIds.has(calendar.id) && "text-theme-secondary",
              )}
            >
              {calendar.name}
            </span>
          )}
          {calendar.access === "reader" ? (
            <span
              role="img"
              aria-label={t("calendar.readOnly")}
              title={t("calendar.readOnly")}
              className="flex shrink-0 text-theme-secondary/70"
            >
              <LockIcon size={11} />
            </span>
          ) : calendar.id === defaultId ? (
            <span className="shrink-0 text-[11px] text-theme-secondary">
              {t("calendar.newEvents")}
            </span>
          ) : null}
          {onExport && renamingId !== calendar.id ? (
            <button
              type="button"
              aria-label={t("calendar.exportAsIcsNamed", { name: calendar.name })}
              onClick={() => onExport(calendar)}
              className={cn(
                textButton,
                "pointer-fine:opacity-0 transition-opacity duration-75 pointer-fine:group-hover:opacity-100 pointer-fine:focus-visible:opacity-100",
              )}
            >
              {t("calendar.export")}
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
  const t = useT();
  return (
    <button type="button" className={actionRow} disabled={disabled} onClick={onClick}>
      <LinkIcon size={13} className="shrink-0" />
      <span className="truncate">
        {waiting
          ? isBrowserRuntime()
            ? t("calendar.waitingSignIn")
            : t("calendar.waitingBrowser")
          : label}
      </span>
    </button>
  );
}

const formField =
  "h-7 w-full rounded-md border border-border bg-theme-editor px-2 text-[12.5px] text-foreground outline-none focus-visible:border-foreground/50";

function useRowFocus(open: boolean, waiting: boolean) {
  const slot = useRef<HTMLDivElement>(null);
  const leaving = useRef(false);
  useEffect(() => {
    if (open) leaving.current = false;
    if (!leaving.current || waiting) return;
    leaving.current = false;
    if (document.activeElement === document.body) slot.current?.querySelector("button")?.focus();
  }, [open, waiting]);
  function leave(): void {
    leaving.current = slot.current?.contains(document.activeElement) ?? false;
  }
  return { slot, leave };
}

function ConnectForm({
  busy,
  disabled,
  complete,
  submitLabel,
  busyLabel,
  onSubmit,
  onCancel,
  children,
}: {
  busy: boolean;
  disabled: boolean;
  complete: boolean;
  submitLabel: string;
  busyLabel: string;
  onSubmit: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <form
      className="flex flex-col gap-1.5 rounded-md bg-theme-hover/60 px-1.5 py-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && complete) onSubmit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (!busy) onCancel();
        }
      }}
    >
      {children}
      <div className="flex gap-1">
        <button
          type="submit"
          className={cn(textButton, "aria-disabled:cursor-default aria-disabled:opacity-50")}
          disabled={!busy && (disabled || !complete)}
          aria-disabled={busy || undefined}
        >
          {busy ? busyLabel : submitLabel}
        </button>
        <button type="button" className={textButton} disabled={busy} onClick={onCancel}>
          {t("calendar.cancel")}
        </button>
      </div>
    </form>
  );
}

function AppleConnectForm({
  busy,
  disabled,
  onCancel,
  onConnect,
}: {
  busy: boolean;
  disabled: boolean;
  onCancel: () => void;
  onConnect: (account: string, password: string) => void;
}) {
  const t = useT();
  const [account, setAccount] = useState("");
  const [password, setPassword] = useState("");
  return (
    <ConnectForm
      busy={busy}
      disabled={disabled}
      complete={account.trim() !== "" && password.trim() !== ""}
      submitLabel={t("calendar.connect")}
      busyLabel={t("calendar.connecting")}
      onSubmit={() => onConnect(account, password)}
      onCancel={onCancel}
    >
      <input
        autoFocus
        type="email"
        autoComplete="username"
        placeholder={t("calendar.appleId")}
        aria-label={t("calendar.appleId")}
        value={account}
        onChange={(event) => setAccount(event.target.value)}
        className={formField}
      />
      <input
        type="password"
        autoComplete="off"
        placeholder={t("calendar.appPassword")}
        aria-label={t("calendar.appPassword")}
        value={password}
        onChange={(event) => setPassword(event.target.value)}
        className={formField}
      />
      <p className="m-0 text-[11px] leading-snug text-theme-secondary">
        {t("calendar.appleSeparatePassword")}{" "}
        <button
          type="button"
          className="text-foreground underline underline-offset-2"
          onClick={() => void openExternalUrl(APPLE_PASSWORDS_URL)}
        >
          {t("calendar.appleMakeOne")}
        </button>
        {t("calendar.appleWhere")}
      </p>
    </ConnectForm>
  );
}

function LinkConnectForm({
  busy,
  disabled,
  onCancel,
  onConnect,
}: {
  busy: boolean;
  disabled: boolean;
  onCancel: () => void;
  onConnect: (url: string, name: string | null) => void;
}) {
  const t = useT();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  return (
    <ConnectForm
      busy={busy}
      disabled={disabled}
      complete={url.trim() !== ""}
      submitLabel={t("calendar.linkConnect")}
      busyLabel={t("calendar.linkConnecting")}
      onSubmit={() => onConnect(url.trim(), name.trim() || null)}
      onCancel={onCancel}
    >
      <input
        autoFocus
        type="text"
        inputMode="url"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        placeholder={t("calendar.linkAddress")}
        aria-label={t("calendar.linkAddress")}
        value={url}
        onChange={(event) => setUrl(event.target.value)}
        onPaste={(event) => {
          const text = event.clipboardData.getData("text/plain").trim();
          const link = /[\s<>"]/.test(text) ? pastedLink(text) : null;
          if (link === null) return;
          event.preventDefault();
          setUrl(link);
        }}
        className={formField}
      />
      <input
        type="text"
        autoComplete="off"
        placeholder={t("calendar.linkName")}
        aria-label={t("calendar.linkName")}
        value={name}
        onChange={(event) => setName(event.target.value)}
        className={formField}
      />
      <p className="m-0 text-[11px] leading-snug text-theme-secondary">{t("calendar.linkNote")}</p>
    </ConnectForm>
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
 * @description The calendars of this workspace, the connected Google, Outlook
 * and Apple accounts and the subscribed links, each shown or hidden by its dot,
 * with context menus, local calendar creation/renaming/recoloring, .ics
 * import/export, and account sync.
 * @example <CalendarList store={store} />
 */
export const CalendarList = memo(function CalendarList({ store }: { store: RendererStore }) {
  const t = useT();
  const calendars = useRangeCalendars();
  const [connections, reload] = useConnections();
  const defaultId = useRendererSelector(store, selectDefaultCalendar);
  const [running, setRunning] = useState<readonly string[]>([]);
  const busy = running.length > 0;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [menuCalendarId, setMenuCalendarId] = useState<string | null>(null);
  const [appleOpen, setAppleOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const appleFocus = useRowFocus(appleOpen, busy);
  const linkFocus = useRowFocus(linkOpen, busy);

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
    setRunning((current) => [...current, key]);
    try {
      await work();
    } catch (error) {
      const reason =
        error !== null && typeof error === "object" && "message" in error
          ? String(error.message)
          : String(error);
      showToast({ message: `${failure}: ${reason}` });
    } finally {
      setRunning((current) => current.toSpliced(current.indexOf(key), 1));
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
        if (events.length === 0) throw new Error(t("calendar.fileHasNoEvents"));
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
        showToast({
          message: t("calendar.imported", { count: events.length, file: file.name }),
        });
      },
      t("calendar.notImported"),
    );
  }

  function exportCalendar(calendar: CalendarRecord): void {
    void act(
      calendar.id,
      async () => {
        const text = await writeCalendarFile(calendar.id, calendar.name);
        await saveTextFile(t("calendar.exportCalendar"), `${calendar.name}.ics`, "ics", text);
      },
      t("calendar.notExported"),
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
      t("calendar.notCreated"),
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
      t("calendar.notRenamed"),
    );
  }

  function recolorCalendar(calendar: CalendarRecord, color: CalendarColor): void {
    if (calendar.color === color) return;
    void act(
      calendar.id,
      () => commitOperations(store, [recolorCalendarOperation(calendar.id, color, Date.now())]),
      t("calendar.colorNotChanged"),
    );
  }

  function closeApple(): void {
    appleFocus.leave();
    setAppleOpen(false);
  }

  function closeLink(): void {
    linkFocus.leave();
    setLinkOpen(false);
  }

  function removeCalendar(calendar: CalendarRecord): void {
    void act(
      calendar.id,
      async () => {
        await commitOperations(store, [deleteCalendarOperation(calendar.id, Date.now())]);
        setCalendarHidden(store, calendar.id, false);
      },
      t("calendar.notDeleted"),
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
          aria-label={t("calendar.calendars")}
          onContextMenu={handleContextMenu}
          className="flex flex-1 flex-col gap-3 border-t border-sidebar-border p-3"
        >
          <div className="flex items-center justify-between gap-1 pl-1.5">
            <h2 className="m-0 text-[11.5px] font-[560] text-theme-secondary">
              {t("calendar.calendars")}
            </h2>
            <button
              type="button"
              aria-label={t("calendar.newCalendar")}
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
              store={store}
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
              aria-label={t("calendar.newCalendarName")}
              placeholder={t("calendar.calendarName")}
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
                    {t("calendar.disconnectConfirm", { account: connection.account })}
                  </p>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      autoFocus
                      className={cn(textButton, "text-destructive hover:text-destructive")}
                      disabled={busy}
                      onClick={() =>
                        void act(
                          connection.id,
                          () => googleCalendarDisconnect(connection.id),
                          t("calendar.notDisconnected"),
                        )
                      }
                    >
                      {running.includes(connection.id)
                        ? t("calendar.disconnecting")
                        : t("calendar.disconnect")}
                    </button>
                    <button
                      type="button"
                      className={textButton}
                      onClick={() => setConfirming(null)}
                    >
                      {t("calendar.cancel")}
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
                    aria-label={t("calendar.syncNowStatus", { status: syncedText(connection) })}
                    title={t("calendar.syncNowStatus", { status: syncedText(connection) })}
                    className={iconButton}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        connection.id,
                        () => googleCalendarSync(),
                        t("calendar.notSyncedFailure"),
                      )
                    }
                  >
                    <RefreshIcon
                      size={12}
                      className={cn(running.includes(connection.id) && "animate-spin")}
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={t("calendar.disconnectAccount", { account: connection.account })}
                    title={t("calendar.disconnect")}
                    className={iconButton}
                    disabled={busy}
                    onClick={() => setConfirming(connection.id)}
                  >
                    <UnlinkIcon size={12} />
                  </button>
                </div>
              )}
              <CalendarRows
                store={store}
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
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              <UploadIcon size={13} className="shrink-0" />
              <span className="truncate">
                {running.includes("import") ? t("calendar.importing") : t("calendar.importIcs")}
              </span>
            </button>
            <ConnectRow
              label={t("calendar.connectGoogle")}
              waiting={running.includes("connect-google")}
              disabled={busy}
              onClick={() =>
                void act(
                  "connect-google",
                  () => googleCalendarConnect("google"),
                  t("calendar.googleNotConnected"),
                )
              }
            />
            <ConnectRow
              label={t("calendar.connectOutlook")}
              waiting={running.includes("connect-outlook")}
              disabled={busy}
              onClick={() =>
                void act(
                  "connect-outlook",
                  () => googleCalendarConnect("outlook"),
                  t("calendar.outlookNotConnected"),
                )
              }
            />
            {isBrowserRuntime() ? null : (
              <div ref={appleFocus.slot}>
                {appleOpen ? (
                  <AppleConnectForm
                    busy={running.includes("connect-apple")}
                    disabled={busy}
                    onCancel={closeApple}
                    onConnect={(account, password) =>
                      void act(
                        "connect-apple",
                        async () => {
                          await caldavCalendarConnect(account, password);
                          closeApple();
                        },
                        t("calendar.appleNotConnected"),
                      )
                    }
                  />
                ) : (
                  <ConnectRow
                    label={t("calendar.connectApple")}
                    waiting={false}
                    disabled={busy}
                    onClick={() => setAppleOpen(true)}
                  />
                )}
              </div>
            )}
            {isBrowserRuntime() ? null : (
              <div ref={linkFocus.slot}>
                {linkOpen ? (
                  <LinkConnectForm
                    busy={running.includes("connect-link")}
                    disabled={busy}
                    onCancel={closeLink}
                    onConnect={(url, name) =>
                      void act(
                        "connect-link",
                        async () => {
                          await icsCalendarConnect(url, name);
                          closeLink();
                        },
                        t("calendar.linkNotConnected"),
                      )
                    }
                  />
                ) : (
                  <ConnectRow
                    label={t("calendar.linkSubscribe")}
                    waiting={false}
                    disabled={busy}
                    onClick={() => setLinkOpen(true)}
                  />
                )}
              </div>
            )}
          </div>
        </section>
      </ContextMenuTrigger>
      <ContextMenuContent className="min-w-52">
        {menuCalendar ? (
          <>
            <ContextMenuLabel className="max-w-52 truncate">{menuCalendar.name}</ContextMenuLabel>
            <CalendarVisibilityItems store={store} calendar={menuCalendar} calendars={calendars} />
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
                {t("calendar.newEventIn", { name: menuCalendar.name })}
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
                {t("calendar.useForNewEvents")}
              </ContextMenuItem>
            ) : null}
            {menuCalendar.kind === "local" ? (
              <>
                <ContextMenuItem onClick={() => startRename(menuCalendar)} className="gap-2">
                  <PencilIcon className="h-4 w-4" />
                  {t("calendar.rename")}
                </ContextMenuItem>
                <ContextMenuSub>
                  <ContextMenuSubTrigger className="gap-2">
                    <PaletteIcon className="h-4 w-4" />
                    {t("calendar.color")}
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
                  {t("calendar.exportAsIcs")}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem
                  onClick={() => removeCalendar(menuCalendar)}
                  className="gap-2 text-destructive focus:text-destructive"
                >
                  <Trash2Icon className="h-4 w-4" />
                  {t("calendar.deleteCalendar")}
                </ContextMenuItem>
              </>
            ) : (
              <ContextMenuItem
                onClick={() =>
                  void act(
                    menuCalendar.connectionId ?? "sync",
                    () => googleCalendarSync(),
                    t("calendar.notSyncedFailure"),
                  )
                }
                className="gap-2"
              >
                <RefreshIcon className="h-4 w-4" />
                {t("calendar.syncNow")}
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
              {t("calendar.newCalendar")}
            </ContextMenuItem>
            <ContextMenuItem onClick={() => fileInput.current?.click()} className="gap-2">
              <UploadIcon className="h-4 w-4" />
              {t("calendar.importIcs")}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
});
