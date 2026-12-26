import { t } from "@/shared/i18n/translate";
import { noop } from "@skriuw/shared/helpers/noop";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import type { WorkspaceOperation } from "@skriuw/renderer-core/contracts/workspace";
import { publishTransferReport } from "@/features/transfer/dialogs/report";
import {
  detectImportSource,
  importSourceKey,
  withFileTimes,
  type ImportBundle,
  type ImportSourceAdapter,
} from "@/features/transfer/import/parsing/bundle";
import { convertFormatsToMarkdown } from "@/features/transfer/file-formats";
import { toOpenedFileReceipts, type OpenedFile } from "@/features/transfer/opened-file-origin";
import {
  planImportBundle,
  type ImportBundlePlan,
  type ImportDuplicateMode,
  type JournalRootState,
} from "@/features/transfer/import/planning/bundle";
import { applyImportGrouping } from "@/features/transfer/import/planning/grouping";
import { buildImportPreviewCandidate } from "@/features/transfer/import/planning/preview";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { JOURNAL_ROOT_ID } from "@skriuw/renderer-core/journal/constants";
import { journalEntryDateKey } from "@skriuw/renderer-core/journal/days";
import {
  requestImportPreview,
  type ImportPreviewSelection,
} from "@/features/transfer/dialogs/preview-controller";
import {
  beginImportProgress,
  throwIfImportCancelled,
} from "@/features/transfer/dialogs/progress-controller";
import { cleanupImportSource, prepareImportSources } from "@/features/transfer/files/access";
import {
  allowsRemoteImageDownload,
  distinctDownloadableImages,
  downloadRemoteImages,
  importPlannedImages,
  preflightPlannedImages,
  readablePlannedImageCount,
} from "./images";

export type CommitOperations = (operations: WorkspaceOperation[]) => Promise<void>;

export type ImportNotesOptions = {
  /** Destination the preview dialog opens with; null/omitted opens on the root. */
  initialDestinationFolderId?: string | null;
  /** Runs after a successful commit with the notes the import created. */
  onImported?: (result: { createdNoteIds: readonly string[] }) => void;
  /** Imports into the workspace root with the detected source, without the preview dialog or report. */
  skipPreview?: boolean;
  /**
   * A file the operating system opened, recorded as the note's origin. With a
   * `noteId` the file replaces the body of that note instead of creating one.
   */
  openedFile?: OpenedFile & { noteId?: string };
};

function journalRootState(state: RendererState): JournalRootState {
  const root = state.sourceNodes.get(JOURNAL_ROOT_ID);
  if (!root) {
    return "missing";
  }
  return root.deletedAt === null ? "present" : "trashed";
}

function journalDates(state: RendererState): ReadonlySet<DateKey> {
  return new Set(
    (state.childrenByParent.get(JOURNAL_ROOT_ID) ?? []).flatMap((noteId) => {
      const dateKey = journalEntryDateKey(state, noteId);
      return dateKey === null ? [] : [dateKey];
    }),
  );
}

export async function importNotesFromPath(
  store: RendererStore,
  commit: CommitOperations,
  sourcePaths: string[],
  options: ImportNotesOptions = {},
): Promise<void> {
  const sourcePath =
    sourcePaths.length === 1 && sourcePaths[0]
      ? sourcePaths[0]
      : t("transfer.selectedFiles", { count: sourcePaths.length });
  const intake = beginImportProgress({
    phase: "reading",
    completed: 0,
    total: null,
    cancellable: true,
  });
  let finishCommitProgress = noop;
  let prepared: Awaited<ReturnType<typeof prepareImportSources>> | null = null;
  try {
    prepared = await prepareImportSources(sourcePaths);
    const { importSources } = await import("@/features/transfer/import/sources/registry");
    throwIfImportCancelled(intake.signal);
    const tree = convertFormatsToMarkdown(prepared.tree);
    const detectedSource = detectImportSource(importSources, tree);
    if (!detectedSource) {
      publishTransferReport({
        title: t("transfer.nothingToImport"),
        lines: [t("transfer.noImportableNotes", { source: sourcePath })],
      });
      return;
    }
    const at = Date.now();
    const state = store.getState();
    const sourceKey = await importSourceKey(sourcePaths.join("\n"));
    const existingNotes = [...state.nodes.values()]
      .filter((node) => node.kind === "note")
      .map((node) => ({ id: node.id, title: node.title }));
    const presentNoteIds = new Set(existingNotes.map((note) => note.id));
    const existingTags = [...state.tags.values()].map((tag) => ({
      id: tag.id,
      name: tag.name,
    }));
    const existingDocuments = new Map(
      [...state.documents.values()].flatMap((document) => {
        const node = state.nodes.get(document.noteId);
        return node
          ? [
              [
                document.noteId,
                {
                  id: document.noteId,
                  title: node.title,
                  revision: document.revision,
                },
              ] as const,
            ]
          : [];
      }),
    );
    const duplicateModes: readonly ImportDuplicateMode[] = ["skip", "update", "copy"];
    const existingJournalDates = journalDates(state);
    const journalRoot = journalRootState(state);
    const scoredSources = importSources
      .map((source) => ({ source, score: source.detect(tree) }))
      .filter(({ score }) => score > 0)
      .sort((left, right) => right.score - left.score);
    intake.update({
      phase: "parsing",
      completed: 0,
      total: scoredSources.length,
      cancellable: true,
    });
    const candidates: {
      source: ImportSourceAdapter;
      bundle: ImportBundle;
      variants: Record<
        ImportDuplicateMode,
        {
          plan: ImportBundlePlan;
          preview: ReturnType<typeof buildImportPreviewCandidate>;
        }
      >;
    }[] = [];
    for (const [index, { source }] of scoredSources.entries()) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      throwIfImportCancelled(intake.signal);
      const bundle = withFileTimes(source.parse(tree), tree);
      const updatedNoteId = options.openedFile?.noteId;
      const receipts = updatedNoteId
        ? bundle.notes.map((note) => ({
            provider: source.id,
            sourceKey,
            sourcePath: note.relativePath,
            noteId: updatedNoteId,
            importedAt: at,
          }))
        : state.importReceipts;
      const variants = Object.fromEntries(
        duplicateModes.map((duplicateMode) => {
          const plan = planImportBundle(
            bundle,
            at,
            () => crypto.randomUUID(),
            existingNotes,
            existingTags,
            {
              duplicateMode,
              sourceKey,
              receipts,
              presentNoteIds,
              existingDocuments,
              existingPropertiesByNoteId: state.propertiesByNoteId,
              existingJournalDates,
              journalRoot,
            },
          );
          return [
            duplicateMode,
            {
              plan,
              preview: buildImportPreviewCandidate(bundle, plan, tree),
            },
          ];
        }),
      ) as Record<
        ImportDuplicateMode,
        {
          plan: ImportBundlePlan;
          preview: ReturnType<typeof buildImportPreviewCandidate>;
        }
      >;
      candidates.push({ source, bundle, variants });
      intake.update({
        phase: "parsing",
        completed: index + 1,
        total: scoredSources.length,
        cancellable: true,
      });
    }
    const imageCache = await preflightPlannedImages(
      candidates.flatMap((candidate) =>
        duplicateModes.map((mode) => candidate.variants[mode].plan),
      ),
      prepared.assetRoot,
      intake.signal,
      (completed, total) =>
        intake.update({
          phase: "images",
          completed,
          total,
          cancellable: true,
        }),
      new Map(candidates.flatMap((candidate) => [...(candidate.bundle.embeddedFiles ?? [])])),
    );
    for (const candidate of candidates) {
      for (const mode of duplicateModes) {
        const variant = candidate.variants[mode];
        variant.preview = buildImportPreviewCandidate(
          candidate.bundle,
          variant.plan,
          tree,
          readablePlannedImageCount(variant.plan, imageCache),
        );
      }
    }
    intake.finish();
    const selection: ImportPreviewSelection | null = options.skipPreview
      ? {
          sourceId: detectedSource.id,
          destinationFolderId: null,
          duplicateMode: options.openedFile?.noteId ? "update" : "copy",
          recordSource: false,
          groupIntoSourceFolder: false,
          groupByYear: false,
        }
      : await requestImportPreview({
          sourcePath,
          candidates: candidates.map((candidate) => ({
            sourceId: candidate.source.id,
            sourceLabel: candidate.source.label,
            variants: Object.fromEntries(
              duplicateModes.map((mode) => [mode, candidate.variants[mode].preview]),
            ) as Record<ImportDuplicateMode, ReturnType<typeof buildImportPreviewCandidate>>,
          })),
          detectedSourceId: detectedSource.id,
          destinations: [
            { id: null, label: t("transfer.workspaceRoot") },
            ...state.nodeOrder.flatMap((id) => {
              const node = state.nodes.get(id);
              return node?.kind === "folder"
                ? [{ id, label: `${"  ".repeat(node.depth)}${node.title}` }]
                : [];
            }),
          ],
          initialDestinationFolderId: options.initialDestinationFolderId ?? null,
        });
    if (!selection) {
      return;
    }
    const selected = candidates.find((candidate) => candidate.source.id === selection.sourceId);
    if (!selected) {
      return;
    }
    const { bundle } = selected;
    const { plan } = selected.variants[selection.duplicateMode];
    const groupingOperations = applyImportGrouping(
      plan.operations,
      {
        destinationFolderId: selection.destinationFolderId,
        sourceFolderLabel: selection.groupIntoSourceFolder ? bundle.sourceLabel : null,
        groupByYear: selection.groupByYear,
        existingNodes: [...store.getState().nodes.values()].map((node) => ({
          id: node.id,
          parentId: node.parentId,
          kind: node.kind,
          title: node.title,
        })),
      },
      at,
      () => crypto.randomUUID(),
    );
    plan.operations.unshift(...groupingOperations);
    const allowRemoteImages = await allowsRemoteImageDownload(
      store,
      commit,
      distinctDownloadableImages(plan),
    );
    const commitProgress = beginImportProgress({
      phase: "images",
      completed: 0,
      total: null,
      cancellable: true,
    });
    finishCommitProgress = commitProgress.finish;
    const images = await importPlannedImages(
      plan,
      prepared.assetRoot,
      at,
      commitProgress.signal,
      (completed, total) =>
        commitProgress.update({
          phase: "images",
          completed,
          total,
          cancellable: true,
        }),
      imageCache,
    );
    throwIfImportCancelled(commitProgress.signal);
    const remote = allowRemoteImages
      ? await downloadRemoteImages(plan, at, commitProgress.signal, (completed, total) =>
          commitProgress.update({
            phase: "images",
            completed,
            total,
            cancellable: true,
          }),
        )
      : null;
    throwIfImportCancelled(commitProgress.signal);
    const operations = [
      ...plan.journalRootOperations,
      ...(options.openedFile
        ? await toOpenedFileReceipts(plan.operations, plan.contentOperations, options.openedFile)
        : plan.operations),
      ...(selection.recordSource ? plan.sourcePropertyOperations : []),
      ...images.attachOperations,
      ...(remote?.attachOperations ?? []),
      ...plan.contentOperations,
    ];
    if (operations.length > 0) {
      commitProgress.update({
        phase: "committing",
        completed: 0,
        total: 1,
        cancellable: false,
      });
      await commit(operations);
    }
    commitProgress.finish();
    options.onImported?.({
      createdNoteIds: plan.operations.flatMap((operation) =>
        operation.type === "create_note" ? [operation.id] : [],
      ),
    });
    if (options.skipPreview) {
      return;
    }
    publishTransferReport({
      title: t("transfer.importComplete", { source: bundle.sourceLabel }),
      lines: [
        t("transfer.importSummary", {
          notes: t("transfer.newNoteCount", { count: plan.createdNotes }),
          updated: plan.updatedNotes,
          skipped: plan.skippedDuplicates,
          folders: t("transfer.folderCount", {
            count: plan.folderCount + groupingOperations.length,
          }),
          source: sourcePath,
        }),
        ...(images.imported > 0 ? [t("transfer.importedImages", { count: images.imported })] : []),
        ...(images.skipped > 0
          ? [t("transfer.skippedUnreadableImages", { count: images.skipped })]
          : []),
        ...(remote && remote.imported > 0
          ? [t("transfer.downloadedRemoteImages", { count: remote.imported })]
          : []),
        ...(remote && remote.failed > 0
          ? [t("transfer.remoteDownloadFailed", { count: remote.failed })]
          : []),
        ...(plan.remoteImages - (remote?.imported ?? 0) > 0
          ? [
              t("transfer.blockedRemoteImages", {
                count: plan.remoteImages - (remote?.imported ?? 0),
              }),
            ]
          : []),
        ...(plan.unresolvedReferences > 0
          ? [t("transfer.keptWikiLinks", { count: plan.unresolvedReferences })]
          : []),
        ...(plan.preservedSources > 0
          ? [t("transfer.preservedRawNotes", { count: plan.preservedSources })]
          : []),
        ...(plan.createdTags > 0 ? [t("transfer.createdTags", { count: plan.createdTags })] : []),
        ...(plan.journalDays > 0
          ? [t("transfer.addedJournalDays", { count: plan.journalDays })]
          : []),
        ...(plan.journalConflicts > 0
          ? [t("transfer.keptJournalConflicts", { count: plan.journalConflicts })]
          : []),
        ...(plan.pinnedNotes > 0 ? [t("transfer.pinnedNotes", { count: plan.pinnedNotes })] : []),
        ...(selection.recordSource && plan.sourcePropertyNotes > 0
          ? [t("transfer.recordedSource", { count: plan.sourcePropertyNotes })]
          : []),
        ...(plan.tagSkippedNotes > 0
          ? [t("transfer.skippedTagsOnRaw", { count: plan.tagSkippedNotes })]
          : []),
        ...(plan.tagPropertyNotes > 0
          ? [t("transfer.storedTagsAsProperty", { count: plan.tagPropertyNotes })]
          : []),
        ...(plan.skippedTags > 0
          ? [t("transfer.skippedInvalidTags", { count: plan.skippedTags })]
          : []),
        ...(tree.skipped > 0
          ? [t("transfer.skippedUnreadableFiles", { count: tree.skipped })]
          : []),
        ...(tree.unsupported ?? []).map((path) => t("transfer.skippedAttachment", { path })),
        ...bundle.warnings.map((warning) => warning.message),
      ],
    });
  } finally {
    intake.finish();
    finishCommitProgress();
    if (prepared?.temporary) {
      await cleanupImportSource(prepared.rootPath).catch(noop);
    }
  }
}
