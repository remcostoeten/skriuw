import type { DatabaseGroup } from "@skriuw/renderer-core/database/arrange";
import type { DatabaseColumn } from "@skriuw/renderer-core/database/columns";
import type { DatabaseWriteProblem } from "@skriuw/renderer-core/database/writes";
import { t } from "@/shared/i18n/translate";

/** A built-in column under its name in the active language; properties keep theirs. */
export function localizeColumn(column: DatabaseColumn): DatabaseColumn {
  if (column.kind !== "built-in") return column;
  switch (column.key) {
    case "title":
      return { ...column, name: t("database.nameColumn") };
    case "folder":
      return { ...column, name: t("database.folderColumn") };
    case "created":
      return { ...column, name: t("database.createdColumn") };
    case "updated":
      return { ...column, name: t("database.updatedColumn") };
    case "words":
      return { ...column, name: t("database.wordsColumn") };
  }
}

export function groupLabel(group: DatabaseGroup, column: DatabaseColumn): string {
  if (column.type === "checkbox") {
    return group.key === "checked"
      ? group.label
      : t("database.notValue", { name: column.name.toLowerCase() });
  }
  return group.key === null ? t("database.noValue", { name: column.name }) : group.label;
}

/** A layout problem the store reports in English, in the active language. */
export function layoutProblemText(message: string): string {
  switch (message) {
    case "Saved database layouts are unreadable. Changing this layout starts them over.":
      return t("database.layoutsUnreadable");
    case "These layouts were saved by a newer version of Skriuw.":
      return t("database.layoutsNewer");
    case "This database's saved layout is unreadable. Changing it starts a new one.":
      return t("database.layoutUnreadable");
    case "Database layouts were saved by a newer version of Skriuw.":
      return t("database.layoutsNewerSaved");
    case "This database layout is too large to save.":
      return t("database.layoutTooLarge");
    default:
      return message;
  }
}

export function writeRefusalText(refusal: {
  message: string;
  problem?: DatabaseWriteProblem;
}): string {
  const { problem } = refusal;
  if (!problem) return refusal.message;
  switch (problem.code) {
    case "noteGone":
      return t("database.noteGone");
    case "folderGone":
      return t("database.folderTrashedOrGone");
    case "typeDiffers":
      return t("database.typeDiffers", { name: problem.name });
    case "tooManyProperties":
      return t("database.tooManyProperties", { max: problem.max });
    case "wrongValue":
      return t("database.wrongValue", { name: problem.name });
    case "noOptions":
      return t("database.noOptions", { name: problem.name });
    case "tooManyOptions":
      return t("database.tooManyOptions", { name: problem.name, max: problem.max });
  }
}
