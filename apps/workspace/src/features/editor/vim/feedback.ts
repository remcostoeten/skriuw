import { t } from "@/shared/i18n/translate";

export type VimFeedbackUnit = "line" | "character";

export type VimFeedbackAction =
  | "yanked"
  | "deleted"
  | "changed"
  | "indented"
  | "outdented"
  | "put"
  | "joined"
  | "replaced";

const LINE_MESSAGES = {
  yanked: "editor.linesYanked",
  deleted: "editor.linesDeleted",
  changed: "editor.linesChanged",
  indented: "editor.linesIndented",
  outdented: "editor.linesOutdented",
  put: "editor.linesPut",
  joined: "editor.linesJoined",
  replaced: "editor.linesChanged",
} as const satisfies Record<VimFeedbackAction, string>;

const CHARACTER_MESSAGES = {
  yanked: "editor.charactersYanked",
  deleted: "editor.charactersDeleted",
  changed: "editor.charactersChanged",
  indented: "editor.charactersIndented",
  outdented: "editor.charactersOutdented",
  put: "editor.charactersPut",
  joined: "editor.charactersChanged",
  replaced: "editor.charactersReplaced",
} as const satisfies Record<VimFeedbackAction, string>;

export function countFeedback(
  count: number,
  unit: VimFeedbackUnit,
  action: VimFeedbackAction,
): string {
  const messages = unit === "line" ? LINE_MESSAGES : CHARACTER_MESSAGES;
  return t(messages[action], { count });
}
