import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { importOperations } from "@skriuw/renderer-core/calendar/import";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { commitOperations } from "@/store/commit";
import type {
  CalendarColor,
  CalendarConnection,
  CalendarRecord,
} from "@skriuw/renderer-core/contracts/workspace";
import {
  googleCalendarConnect,
  googleCalendarConnections,
  googleCalendarDisconnect,
  googleCalendarSync,
  readCalendarFile,
  saveTextFile,
  writeCalendarFile,
} from "@/platform/runtime/commands";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { cn } from "@/shared/styling/class-names";
import { showToast } from "@/shared/ui/toast";
import { dotClass } from "./colors";
import { calendarRanges, deviceZone, useRangeCalendars } from "./ranges";

const FOCUS_SYNC_MS = 60_000;

const textButton =
  "cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-0.5 text-[11.5px] text-theme-secondary hover:bg-theme-hover hover:text-foreground disabled:cursor-default disabled:opacity-50";

function syncedText(connection: CalendarConnection): string {
  if (connection.lastError) return connection.lastError;
  if (connection.lastSyncedAt === null) return "Not synced yet";
  const minutes = Math.round((Date.now() - connection.lastSyncedAt) / 60_000);
  if (minutes < 1) return "Synced just now";
  if (minutes < 60) return `Synced ${minutes} min ago`;
  return `Synced at ${new Date(connection.lastSyncedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function CalendarRows({
  calendars,
  onExport,
}: {
  calendars: readonly CalendarRecord[];
  onExport?: (calendar: CalendarRecord) => void;
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-0.5 p-0">
      {calendars.map((calendar) => (
        <li
          key={calendar.id}
          className="group flex min-w-0 items-center gap-2 px-1 py-0.5 text-[12.5px]"
        >
          <span className={cn("size-2 shrink-0 rounded-full", dotClass(calendar.color))} />
          <span className="min-w-0 flex-1 truncate">{calendar.name}</span>
          {calendar.access === "reader" ? (
            <span className="shrink-0 text-[11px] text-theme-secondary">read-only</span>
          ) : null}
          {onExport ? (
            <button
              type="button"
              aria-label={`Export ${calendar.name} as .ics`}
              onClick={() => onExport(calendar)}
              className={cn(
                textButton,
                "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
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

function useConnections(): [readonly CalendarConnection[], () => void] {
  const [connections, setConnections] = useState<readonly CalendarConnection[]>([]);
  const version = useSyncExternalStore(calendarRanges.subscribe, calendarRanges.version);
  const reload = useCallback(() => {
    if (isBrowserRuntime()) return;
    googleCalendarConnections().then(setConnections, (error: unknown) =>
      console.error("calendar connections could not load", error),
    );
  }, []);
  useEffect(reload, [reload, version]);
  return [connections, reload];
}

/**
 * @name CalendarList
 * @description The calendars of this workspace and the connected Google
 * accounts, with connect, sync and disconnect.
 * @example <CalendarList store={store} />
 */
export function CalendarList({ store }: { store: RendererStore }) {
  const calendars = useRangeCalendars();
  const [connections, reload] = useConnections();
  const [busy, setBusy] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const desktop = !isBrowserRuntime();

  useEffect(() => {
    if (!desktop || connections.length === 0) return;
    let last = 0;
    function onFocus(): void {
      if (Date.now() - last < FOCUS_SYNC_MS) return;
      last = Date.now();
      void googleCalendarSync().then(reload, () => reload());
    }
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [desktop, connections.length, reload]);

  async function act(key: string, work: () => Promise<unknown>, failure: string): Promise<void> {
    setBusy(key);
    try {
      await work();
    } catch (error) {
      showToast({ message: `${failure}: ${String(error)}` });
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
  return (
    <section
      aria-label="Calendars"
      className="flex flex-col gap-2 border-t border-sidebar-border p-3"
    >
      <h2 className="m-0 text-[11.5px] font-[560] text-theme-secondary">Calendars</h2>
      {local.length > 0 ? (
        <CalendarRows calendars={local} onExport={desktop ? exportCalendar : undefined} />
      ) : null}
      {connections.map((connection) => (
        <div key={connection.id} className="flex flex-col gap-1">
          <div className="flex min-w-0 items-center justify-between gap-1">
            <span className="truncate text-[12px] text-foreground">{connection.account}</span>
          </div>
          <CalendarRows
            calendars={calendars.filter((calendar) => calendar.connectionId === connection.id)}
          />
          <p
            className={cn(
              "m-0 px-1 text-[11px]",
              connection.lastError ? "text-destructive" : "text-theme-secondary",
            )}
          >
            {syncedText(connection)}
          </p>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              className={textButton}
              disabled={busy !== null}
              onClick={() =>
                void act(connection.id, googleCalendarSync, "Google Calendar did not sync")
              }
            >
              {busy === connection.id ? "Syncing…" : "Sync now"}
            </button>
            <button
              type="button"
              className={cn(textButton, confirming === connection.id && "text-destructive")}
              disabled={busy !== null}
              onClick={() =>
                confirming === connection.id
                  ? void act(
                      connection.id,
                      () => googleCalendarDisconnect(connection.id),
                      "Google Calendar did not disconnect",
                    )
                  : setConfirming(connection.id)
              }
            >
              {confirming === connection.id
                ? "Disconnect and remove its events here"
                : "Disconnect"}
            </button>
          </div>
        </div>
      ))}
      {desktop ? (
        <>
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
            className={cn(textButton, "self-start")}
            disabled={busy !== null}
            onClick={() => fileInput.current?.click()}
          >
            {busy === "import" ? "Importing…" : "Import .ics file"}
          </button>
        </>
      ) : null}
      {desktop ? (
        <button
          type="button"
          className={cn(textButton, "self-start")}
          disabled={busy !== null}
          onClick={() =>
            void act("connect", googleCalendarConnect, "Google Calendar did not connect")
          }
        >
          {busy === "connect" ? "Waiting for Google in your browser…" : "Connect Google Calendar"}
        </button>
      ) : local.length === 0 ? (
        <p className="m-0 text-[11.5px] text-theme-secondary">
          Google Calendar connects in the desktop app.
        </p>
      ) : null}
    </section>
  );
}
