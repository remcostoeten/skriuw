import { isDateKey, todayKey } from "@skriuw/renderer-core/journal/dates";
import {
  resolveAppRoute,
  resolveRouteFocus,
  type AppRoute,
} from "@skriuw/renderer-core/route/app-route";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { shortcutDefinition } from "@/commands/bindings";
import type { AppCommand } from "@/commands/registry";
import { activateNote } from "@/features/notes/navigation";
import { focusedFolderId } from "@/features/notes/focus";
import type { ExportFormat } from "./document/actions";
import { DownloadIcon, UploadIcon } from "@/shared/icons/static";
import {
  exportNoteAsMarkdown,
  exportWorkspaceAsMarkdown,
  importMarkdownFileIntoWorkspace,
  importMarkdownIntoWorkspace,
  importProviderExportIntoWorkspace,
} from "./actions";

/**
 * Runs the single-file import, targeting the sidebar's focused folder when
 * there is one. A single imported note switches to the notes view and opens,
 * matching the folder/archive import flows' hands-off default of just
 * reporting the result when more than one note lands.
 */
async function runImportMarkdownFile(
  store: RendererStore,
  navigate: (route: AppRoute) => void,
): Promise<void> {
  const initialDestinationFolderId = focusedFolderId(store.getState());
  const createdNoteIds = await importMarkdownFileIntoWorkspace(store, initialDestinationFolderId);
  const [noteId] = createdNoteIds ?? [];
  if (noteId !== undefined && createdNoteIds?.length === 1) {
    navigate("notes");
    activateNote(store, noteId);
  }
}

const DOCUMENT_EXPORTS = [
  { format: "pdf", label: "Export note as PDF (print)…" },
  { format: "html", label: "Export note as HTML…" },
  { format: "docx", label: "Export note as Word document…" },
] as const;

const YEARBOOK_EXPORTS = [
  { format: "pdf", label: "Export journal year book as PDF (print)…" },
  { format: "html", label: "Export journal year book as HTML…" },
] as const;

/** The year of the journal day on screen, otherwise the current one. */
function yearbookYear(): number {
  const hash = window.location.hash;
  const focus = resolveAppRoute(hash) === "journal" ? resolveRouteFocus(hash) : null;
  return Number((focus !== null && isDateKey(focus) ? focus : todayKey()).slice(0, 4));
}

async function runYearbookExport(store: RendererStore, format: ExportFormat): Promise<void> {
  const { exportJournalYear } = await import("./document/yearbook");
  await exportJournalYear(store, yearbookYear(), format);
}

async function runDocumentExport(
  store: RendererStore,
  noteId: string,
  format: ExportFormat,
): Promise<void> {
  // The exporters and their renderers load only when an export is asked for.
  const { exportNoteDocument } = await import("./document/actions");
  await exportNoteDocument(store, noteId, format);
}

export function transferCommands(
  store: RendererStore,
  navigate: (route: AppRoute) => void,
): AppCommand[] {
  return [
    {
      id: "export-note-markdown",
      label: "Export note as Markdown…",
      group: "Actions",
      keywords: ["export", "markdown", "save", "file"],
      icon: <DownloadIcon size={15} />,
      enabled: (state) => state.activeNoteId !== null,
      run: () => {
        const noteId = store.getState().activeNoteId;
        if (noteId) {
          void exportNoteAsMarkdown(store, noteId);
        }
      },
    },
    ...DOCUMENT_EXPORTS.map(({ format, label }): AppCommand => ({
      id: `export-note-${format}`,
      label,
      group: "Actions",
      keywords: ["export", "save", "file", "print", format],
      icon: <DownloadIcon size={15} />,
      enabled: (state) => state.activeNoteId !== null,
      run: () => {
        const noteId = store.getState().activeNoteId;
        if (noteId) {
          void runDocumentExport(store, noteId, format);
        }
      },
    })),
    ...YEARBOOK_EXPORTS.map(({ format, label }): AppCommand => ({
      id: `export-journal-year-${format}`,
      label,
      group: "Journal",
      keywords: ["export", "journal", "year", "book", "print", format],
      icon: <DownloadIcon size={15} />,
      hint: "The year of the journal day on screen, otherwise this year",
      run: () => {
        void runYearbookExport(store, format);
      },
    })),
    {
      id: "export-workspace-markdown",
      label: "Export workspace as Markdown…",
      group: "Actions",
      keywords: ["export", "markdown", "backup", "all"],
      icon: <DownloadIcon size={15} />,
      enabled: (state) => state.nodes.size > 0,
      run: () => {
        void exportWorkspaceAsMarkdown(store);
      },
    },
    {
      id: "import-markdown-file",
      label: "Import markdown file…",
      group: "Actions",
      keywords: ["import", "markdown", "file", "single", "note"],
      icon: <UploadIcon size={15} />,
      shortcut: "importMarkdownFile",
      hint: shortcutDefinition("importMarkdownFile").description,
      run: () => {
        void runImportMarkdownFile(store, navigate);
      },
    },
    {
      id: "import-markdown",
      label: "Import notes from folder…",
      group: "Actions",
      keywords: [
        "import",
        "markdown",
        "migrate",
        "folder",
        "obsidian",
        "notion",
        "bear",
        "simplenote",
        "apple notes",
        "joplin",
        "logseq",
        "onenote",
      ],
      icon: <UploadIcon size={15} />,
      run: () => {
        void importMarkdownIntoWorkspace(store);
      },
    },
    {
      id: "import-provider-export",
      label: "Import provider export or files…",
      group: "Actions",
      keywords: [
        "import",
        "archive",
        "zip",
        "bear2bk",
        "notion",
        "simplenote",
        "csv",
        "json",
        "evernote",
        "enex",
        "onenote",
        "mht",
        "keep",
        "standard notes",
      ],
      icon: <UploadIcon size={15} />,
      run: () => {
        void importProviderExportIntoWorkspace(store);
      },
    },
  ];
}
