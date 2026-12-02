import { lastSavedTextFile, rememberPickedFile } from "../src/platform/browser/files";
import {
  applyWorkspaceOperations,
  bootstrapWorkspace,
  closeWorkspaceWindow,
  readCalendarFile,
  readCalendarRange,
  writeCalendarFile,
  exportWorkspaceArchive,
  importWorkspaceArchive,
  rebuildSearchIndex,
  searchIndexStatus,
  searchWorkspace,
} from "../src/platform/runtime/commands";
import type { WorkspaceOperationEnvelope } from "@skriuw/renderer-core/contracts/workspace";
import { importOperations } from "@skriuw/renderer-core/calendar/import";
import { requestExpecting } from "../src/platform/browser/storage";

declare global {
  var browserStorageE2e: {
    write(): Promise<{ id: string; initialNodes: number }>;
    count(id: string): Promise<number>;
    archiveRoundTrip(): Promise<{ markerCopies: number; extraCopies: number }>;
    invalidArchiveRejected(): Promise<{ code: string; nodesAfter: number }>;
    contentSearch(): Promise<{
      hits: number;
      snippet: string;
      diacriticHits: number;
      opaqueHits: number;
      rebuiltHits: number;
      needsRebuildAfter: boolean;
    }>;
    calendar(): Promise<{
      local: string[];
      exported: boolean;
      imported: string[];
      google: string[];
      planned: string;
    }>;
  };
}

function createNoteOperation(
  id: string,
  title: string,
  markdown: string,
): WorkspaceOperationEnvelope {
  return {
    protocolVersion: 1,
    operation: {
      type: "create_note",
      id,
      title,
      placement: { parentId: null, position: { type: "last" } },
      documentJson: { type: "doc", content: [] },
      markdown,
      at: Date.now(),
    },
  };
}

function createFolderOperation(id: string, title: string): WorkspaceOperationEnvelope {
  return {
    protocolVersion: 1,
    operation: {
      type: "create_folder",
      id,
      title,
      placement: { parentId: null, position: { type: "last" } },
      at: Date.now(),
    },
  };
}

window.browserStorageE2e = {
  async write() {
    const id = `browser-opfs-${crypto.randomUUID()}`;
    const before = await bootstrapWorkspace();
    await applyWorkspaceOperations([createFolderOperation(id, "Durable browser folder")]);
    const written = await bootstrapWorkspace();
    if (!written.nodes.some((node) => node.id === id)) {
      throw new Error("accepted browser write was not visible before reopen");
    }
    await closeWorkspaceWindow();
    return { id, initialNodes: before.nodes.length };
  },
  async count(id) {
    const snapshot = await bootstrapWorkspace();
    return snapshot.nodes.filter((node) => node.id === id).length;
  },
  async archiveRoundTrip() {
    const markerId = `archive-marker-${crypto.randomUUID()}`;
    const extraId = `post-export-${crypto.randomUUID()}`;
    await bootstrapWorkspace();
    await applyWorkspaceOperations([createFolderOperation(markerId, "Archive round-trip marker")]);
    const report = await exportWorkspaceArchive();
    const saved = lastSavedTextFile();
    if (!saved || saved.fileName !== report.fileName) {
      throw new Error("archive export did not hand a download to the browser");
    }
    await applyWorkspaceOperations([createFolderOperation(extraId, "Created after export")]);
    const pickedPath = rememberPickedFile(saved.fileName, saved.text);
    const imported = await importWorkspaceArchive(pickedPath);
    const snapshot = imported.snapshot;
    return {
      markerCopies: snapshot.nodes.filter((node) => node.id === markerId).length,
      extraCopies: snapshot.nodes.filter((node) => node.id === extraId).length,
    };
  },
  /**
   * FTS5 has to be compiled into the browser SQLite build, not only the
   * desktop one, or content search silently returns nothing on the web.
   */
  async contentSearch() {
    const id = `browser-search-${crypto.randomUUID()}`;
    await bootstrapWorkspace();
    await applyWorkspaceOperations([
      createNoteOperation(
        id,
        "Reisverslag",
        'Het geërfde café lag naast een oud terras.\n\n```drawing\n{"strokes":[{"pressure":12}]}\n```',
      ),
    ]);
    const hits = await searchWorkspace("terras", 10, [id]);
    const diacritic = await searchWorkspace("cafe", 10, [id]);
    const opaque = await searchWorkspace("pressure", 10, [id]);
    await rebuildSearchIndex();
    const rebuilt = await searchWorkspace("terras", 10, [id]);
    const status = await rebuildSearchIndex();
    return {
      hits: hits.length,
      snippet: hits[0]?.snippet ?? "",
      diacriticHits: diacritic.length,
      opaqueHits: opaque.length,
      rebuiltHits: rebuilt.length,
      needsRebuildAfter: (await searchIndexStatus()).needsRebuild || status.needsRebuild,
    };
  },
  /**
   * The calendar path of the web: local events, an .ics round trip and a
   * Google page all go through the WebAssembly worker and OPFS SQLite.
   */
  async calendar() {
    await bootstrapWorkspace();
    const now = Date.now();
    function envelope(
      operation: WorkspaceOperationEnvelope["operation"],
    ): WorkspaceOperationEnvelope {
      return { protocolVersion: 1, operation };
    }
    await applyWorkspaceOperations([
      envelope({
        type: "create_calendar",
        calendar: {
          id: "web-cal",
          name: "Web",
          color: "blue",
          defaultZone: "UTC",
          defaultReminders: [10],
          createdAt: now,
          updatedAt: now,
        },
      }),
      envelope({
        type: "create_calendar_event",
        event: {
          id: "web-standup",
          calendarId: "web-cal",
          uid: "web-standup@skriuw.com",
          seriesId: null,
          originalStart: null,
          splitFrom: null,
          time: {
            start: { kind: "zoned", local: "2026-12-01T09:00:00", tz: "Europe/Amsterdam" },
            end: { kind: "zoned", local: "2026-12-01T09:30:00", tz: "Europe/Amsterdam" },
            rrule: "FREQ=WEEKLY;COUNT=3",
            rdates: [],
            exdates: [],
          },
          details: {
            title: "Standup",
            location: "",
            description: "",
            reminders: [10],
            transparency: "busy",
          },
          status: { status: "confirmed" },
          link: { noteId: null, taskId: null },
          createdAt: now,
          updatedAt: now,
        },
      }),
    ]);
    const local = (
      await readCalendarRange("2026-12-01", "2027-01-01", "Europe/Amsterdam")
    ).occurrences.map((occurrence) => occurrence.key);
    const file = await writeCalendarFile("web-cal", "Web");
    const events = await readCalendarFile(file);
    await applyWorkspaceOperations(
      importOperations("web-copy", "Copy", events, "UTC", "teal", now).map(envelope),
    );
    const imported = (
      await readCalendarRange("2026-12-01", "2027-01-01", "Europe/Amsterdam")
    ).occurrences
      .filter((occurrence) => occurrence.calendarId === "web-copy")
      .map((occurrence) => occurrence.title);
    await requestExpecting(
      "save_calendar_connection",
      {
        connection: {
          id: "web-google",
          provider: "google",
          account: "me@example.com",
          createdAt: now,
          lastSyncedAt: null,
          lastError: null,
        },
      },
      "unit",
    );
    const calendars = (await requestExpecting(
      "google_calendar_list",
      {
        connectionId: "web-google",
        items: [
          {
            id: "primary@example.com",
            summary: "Me",
            accessRole: "owner",
            timeZone: "Europe/Amsterdam",
          },
        ],
        now,
      },
      "mirror_calendars",
    )) as { id: string }[];
    await requestExpecting(
      "google_calendar_events",
      {
        calendar: calendars[0],
        full: true,
        items: [
          {
            id: "g1",
            status: "confirmed",
            summary: "Dentist",
            start: { dateTime: "2026-12-03T10:00:00+01:00", timeZone: "Europe/Amsterdam" },
            end: { dateTime: "2026-12-03T11:00:00+01:00", timeZone: "Europe/Amsterdam" },
          },
        ],
        syncToken: "token-1",
        now,
      },
      "unit",
    );
    const google = (
      await readCalendarRange("2026-12-01", "2027-01-01", "Europe/Amsterdam")
    ).occurrences
      .filter((occurrence) => occurrence.calendarId === calendars[0]?.id)
      .map((occurrence) => occurrence.title);
    const plan = (await requestExpecting(
      "plan_google_write",
      { change: { kind: "delete", eventId: `${calendars[0]?.id}-g1` } },
      "google_write_plan",
    )) as { method: string; url: string };
    return {
      local,
      exported: file.includes("RRULE:FREQ=WEEKLY;COUNT=3"),
      imported,
      google,
      planned: `${plan.method} ${plan.url}`,
    };
  },
  async invalidArchiveRejected() {
    const pickedPath = rememberPickedFile("not-an-archive.json", '{"hello":"world"}');
    let code = "none";
    try {
      await importWorkspaceArchive(pickedPath);
    } catch (error) {
      code = (error as { code?: string }).code ?? "unknown";
    }
    const snapshot = await bootstrapWorkspace();
    return { code, nodesAfter: snapshot.nodes.length };
  },
};
