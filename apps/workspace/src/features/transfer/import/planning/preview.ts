import { t } from "@/shared/i18n/translate";
import { collectLocalImageSources } from "./images";
import type { MarkdownTree } from "@/features/transfer/import/parsing/tree";
import type { ImportBundle } from "@/features/transfer/import/parsing/bundle";
import type { ImportBundlePlan } from "./bundle";

export type ImportPreviewCandidate = {
  sourceId: string;
  sourceLabel: string;
  noteCount: number;
  folderCount: number;
  localImageCount: number;
  createdTagCount: number;
  propertyCount: number;
  sourcePropertyNoteCount: number;
  warningLines: string[];
};

export function buildImportPreviewCandidate(
  bundle: ImportBundle,
  plan: ImportBundlePlan,
  tree: MarkdownTree,
  readableLocalImageCount?: number,
): ImportPreviewCandidate {
  let localImageCount = 0;
  for (const operation of plan.contentOperations) {
    if (operation.type === "save_document") {
      localImageCount += collectLocalImageSources(operation.documentJson).length;
    }
  }
  const propertyCount = bundle.notes.reduce(
    (total, note) => total + (note.properties?.length ?? 0),
    0,
  );
  const warningLines = [
    ...(plan.duplicateTitles > 0
      ? [t("transfer.duplicateTitlesReview", { count: plan.duplicateTitles })]
      : []),
    ...(plan.unresolvedReferences > 0
      ? [t("transfer.wikiLinksStaySource", { count: plan.unresolvedReferences })]
      : []),
    ...(plan.remoteImages > 0
      ? [t("transfer.remoteStayBlocked", { count: plan.remoteImages })]
      : []),
    ...(plan.preservedSources > 0
      ? [t("transfer.keptInRawMode", { count: plan.preservedSources })]
      : []),
    ...(plan.journalDays > 0 ? [t("transfer.daysToJournal", { count: plan.journalDays })] : []),
    ...(plan.journalConflicts > 0
      ? [t("transfer.journalDaysStayNotes", { count: plan.journalConflicts })]
      : []),
    ...(plan.updatedNotes > 0
      ? [t("transfer.previousWillUpdate", { count: plan.updatedNotes })]
      : []),
    ...(plan.skippedDuplicates > 0
      ? [t("transfer.previousWillSkip", { count: plan.skippedDuplicates })]
      : []),
    ...(readableLocalImageCount !== undefined && localImageCount > readableLocalImageCount
      ? [
          t("transfer.unreadableImagesWillSkip", {
            count: localImageCount - readableLocalImageCount,
          }),
        ]
      : []),
    ...(plan.tagSkippedNotes > 0
      ? [t("transfer.tagsCannotAttach", { count: plan.tagSkippedNotes })]
      : []),
    ...(plan.tagPropertyNotes > 0
      ? [t("transfer.tagsAsProperty", { count: plan.tagPropertyNotes })]
      : []),
    ...(plan.skippedTags > 0
      ? [t("transfer.invalidTagsWillSkip", { count: plan.skippedTags })]
      : []),
    ...(tree.skipped > 0 ? [t("transfer.unreadableFilesWillSkip", { count: tree.skipped })] : []),
    ...(tree.unsupported ?? []).map((path) => t("transfer.attachmentWillSkip", { path })),
    ...bundle.warnings.map((warning) =>
      warning.path ? `${warning.path}: ${warning.message}` : warning.message,
    ),
  ];
  return {
    sourceId: bundle.sourceId,
    sourceLabel: bundle.sourceLabel,
    noteCount: plan.noteCount,
    folderCount: plan.folderCount,
    localImageCount: readableLocalImageCount ?? localImageCount,
    createdTagCount: plan.createdTags,
    propertyCount,
    sourcePropertyNoteCount: plan.sourcePropertyNotes,
    warningLines,
  };
}
