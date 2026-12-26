import { t } from "@/shared/i18n/translate";
import { formatLocale } from "@/shared/i18n/format";
import type { AiCompletionRequest } from "@/contracts/ai";
import type {
  PromptParameters,
  WorkspaceSettings,
} from "@skriuw/renderer-core/contracts/workspace";
import type { AiModelSelection } from "@/features/ai/models/selection";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { lockedNoteAiRefusal, isWithheldFromAi } from "@/features/ai/locked-note";
import { showsCalendar } from "@/features/settings/settings-model";

/**
 * Where an action reads its input from. `caret` is `note` truncated at the
 * cursor: continuing writing must not hand the model the text it is supposed
 * to be writing towards.
 */
export type AiActionScope = "selection" | "note" | "caret";

/**
 * What the run produces. `text` lands in the preview buffer and is applied as
 * one editor transaction; `tasks` and `tags` land in a reviewable plan and are
 * applied through the ordinary task and reference operations after
 * confirmation. `diagram` is a Mermaid fence that joins the text it was drawn
 * from instead of replacing it. `board` is a proposed database board that is
 * only created once the writer accepts it. `event` opens a proposed calendar
 * event in the event panel, where nothing is written until it is saved. `links`
 * is a list of existing notes to link, applied only for the ones kept.
 */
export type AiActionOutcome =
  | "text"
  | "title"
  | "tasks"
  | "tags"
  | "diagram"
  | "board"
  | "event"
  | "links";

type AiActionInstruction = {
  label: string;
  promptLabel: string;
  placeholder: string;
  /** A blank instruction is allowed when the prompt names its own default. */
  required: boolean;
};

export type AiEditorAction = {
  id: string;
  promptId: string;
  label: string;
  scope: AiActionScope;
  outcome: AiActionOutcome;
  instruction: AiActionInstruction | null;
  keywords: readonly string[];
  emptyInputAllowed?: boolean;
};

/**
 * Actions are data, not prompt text: each one names a built-in prompt from the
 * generated library (which a user-customised copy shadows), so the shipped
 * wording lives in `skriuw-domain` and nowhere else.
 */
export const AI_EDITOR_ACTIONS: readonly AiEditorAction[] = [
  {
    id: "rewrite",
    promptId: "rewrite",
    get label() {
      return t("ai.actionRewrite");
    },
    scope: "selection",
    outcome: "text",
    instruction: null,
    keywords: ["reword", "rephrase", "paraphrase"],
  },
  {
    id: "improve",
    promptId: "improve",
    get label() {
      return t("ai.actionImprove");
    },
    scope: "selection",
    outcome: "text",
    instruction: null,
    keywords: ["polish", "sharpen", "better"],
  },
  {
    id: "fix-grammar",
    promptId: "fix-grammar",
    get label() {
      return t("ai.actionFixGrammar");
    },
    scope: "selection",
    outcome: "text",
    instruction: null,
    keywords: ["spelling", "grammar", "typo", "punctuation", "proofread"],
  },
  {
    id: "shorten",
    promptId: "shorten",
    get label() {
      return t("ai.actionShorten");
    },
    scope: "selection",
    outcome: "text",
    instruction: null,
    keywords: ["condense", "trim", "brief", "concise"],
  },
  {
    id: "lengthen",
    promptId: "lengthen",
    get label() {
      return t("ai.actionLengthen");
    },
    scope: "selection",
    outcome: "text",
    instruction: null,
    keywords: ["expand", "elaborate", "develop"],
  },
  {
    id: "simplify",
    promptId: "simplify",
    get label() {
      return t("ai.actionSimplify");
    },
    scope: "selection",
    outcome: "text",
    instruction: null,
    keywords: ["plain", "clarify", "readable", "explain"],
  },
  {
    id: "change-tone",
    promptId: "change-tone",
    get label() {
      return t("ai.actionChangeTone");
    },
    scope: "selection",
    outcome: "text",
    instruction: {
      get label() {
        return t("ai.inputTone");
      },
      promptLabel: "Tone",
      get placeholder() {
        return t("ai.inputTonePlaceholder");
      },
      required: false,
    },
    keywords: ["voice", "formal", "casual", "friendly"],
  },
  {
    id: "translate",
    promptId: "translate",
    get label() {
      return t("ai.actionTranslate");
    },
    scope: "selection",
    outcome: "text",
    instruction: {
      get label() {
        return t("ai.inputLanguage");
      },
      promptLabel: "Target language",
      get placeholder() {
        return t("ai.inputLanguagePlaceholder");
      },
      required: false,
    },
    keywords: ["language", "localise", "localize"],
  },
  {
    id: "diagram",
    promptId: "diagram",
    get label() {
      return t("ai.actionDiagram");
    },
    scope: "selection",
    outcome: "diagram",
    instruction: {
      get label() {
        return t("ai.inputDiagram");
      },
      promptLabel: "Diagram",
      get placeholder() {
        return t("ai.inputDiagramPlaceholder");
      },
      required: false,
    },
    keywords: ["mermaid", "flowchart", "sequence", "chart", "visualize", "visualise"],
  },
  {
    id: "custom",
    promptId: "custom",
    get label() {
      return t("ai.actionCustom");
    },
    scope: "selection",
    outcome: "text",
    instruction: {
      get label() {
        return t("ai.inputInstruction");
      },
      promptLabel: "Instruction",
      get placeholder() {
        return t("ai.inputCustomPlaceholder");
      },
      required: true,
    },
    keywords: ["ask", "prompt", "instruct", "freeform"],
  },
  {
    id: "custom-note",
    promptId: "custom",
    get label() {
      return t("ai.actionCustomNote");
    },
    scope: "note",
    outcome: "text",
    instruction: {
      get label() {
        return t("ai.inputInstruction");
      },
      promptLabel: "Instruction",
      get placeholder() {
        return t("ai.inputCustomNotePlaceholder");
      },
      required: true,
    },
    keywords: ["ask", "prompt", "instruct", "freeform", "whole note", "edit note"],
  },
  {
    id: "continue",
    promptId: "continue",
    get label() {
      return t("ai.actionContinue");
    },
    scope: "caret",
    outcome: "text",
    instruction: null,
    keywords: ["write", "finish", "keep going", "autocomplete"],
  },
  {
    id: "summarize",
    promptId: "summarize",
    get label() {
      return t("ai.actionSummarize");
    },
    scope: "note",
    outcome: "text",
    instruction: null,
    keywords: ["summary", "tldr", "abstract", "recap"],
  },
  {
    id: "outline",
    promptId: "outline",
    get label() {
      return t("ai.actionOutline");
    },
    scope: "note",
    outcome: "text",
    instruction: null,
    keywords: ["structure", "headings", "bullets", "skeleton"],
  },
  {
    id: "title",
    promptId: "title",
    get label() {
      return t("ai.actionTitle");
    },
    scope: "note",
    outcome: "title",
    instruction: null,
    keywords: ["name", "heading", "rename"],
  },
  {
    id: "extract-tasks",
    promptId: "extract-tasks",
    get label() {
      return t("ai.actionExtractTasks");
    },
    scope: "note",
    outcome: "tasks",
    instruction: null,
    keywords: ["todo", "action items", "checklist", "tasks"],
  },
  {
    id: "suggest-tags",
    promptId: "suggest-tags",
    get label() {
      return t("ai.actionSuggestTags");
    },
    scope: "note",
    outcome: "tags",
    instruction: null,
    keywords: ["tag", "topics", "labels", "categorise", "categorize"],
  },
  {
    id: "suggest-links",
    promptId: "suggest-links",
    get label() {
      return t("ai.actionSuggestLinks");
    },
    scope: "note",
    outcome: "links",
    instruction: {
      get label() {
        return t("ai.inputFocus");
      },
      promptLabel: "Focus",
      get placeholder() {
        return t("ai.inputFocusPlaceholder");
      },
      required: false,
    },
    keywords: ["link", "related", "backlinks", "connect", "wikilink"],
  },
  {
    id: "board",
    promptId: "board",
    get label() {
      return t("ai.actionBoard");
    },
    scope: "note",
    outcome: "board",
    instruction: {
      get label() {
        return t("ai.inputBoard");
      },
      promptLabel: "Board",
      get placeholder() {
        return t("ai.inputBoardPlaceholder");
      },
      required: false,
    },
    keywords: ["kanban", "board", "database", "lanes", "cards"],
    emptyInputAllowed: true,
  },
  {
    id: "calendar-event",
    promptId: "calendar-event",
    get label() {
      return t("ai.actionCalendarEvent");
    },
    scope: "selection",
    outcome: "event",
    instruction: null,
    keywords: ["calendar", "event", "appointment", "meeting", "schedule"],
  },
];

/**
 * @name aiActionOffered
 * @description Whether an action belongs on screen with these settings. The
 * calendar action goes away with the calendar.
 *
 * @example
 * aiActionOffered(action, store.getState().settings);
 */
export function aiActionOffered(action: AiEditorAction, settings: WorkspaceSettings): boolean {
  return action.outcome !== "event" || showsCalendar(settings);
}

export function aiEditorAction(id: string): AiEditorAction | null {
  return AI_EDITOR_ACTIONS.find((action) => action.id === id) ?? null;
}

/** Actions offered for a live selection: the bubble menu and its palette twins. */
export function aiSelectionActions(): readonly AiEditorAction[] {
  return AI_EDITOR_ACTIONS.filter((action) => action.scope === "selection");
}

/** Actions that read the note rather than a selection. Palette only. */
export function aiNoteActions(): readonly AiEditorAction[] {
  return AI_EDITOR_ACTIONS.filter((action) => action.scope !== "selection");
}

/**
 * The origin recorded with the run at the provider seam. Each action gets its
 * own id so history can tell a rewrite from a translation without inspecting
 * prompts.
 */
export function aiActionOrigin(action: AiEditorAction): string {
  return `editor:${action.id}`;
}

export const MAX_AI_ACTION_INPUT_BYTES = 128 * 1024;
export const MAX_AI_ACTION_INSTRUCTION_BYTES = 500;
export const AI_ACTION_TIMEOUT_MS = 60_000;
export const AI_ACTION_RETRY_COUNT = 0;

function byteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

/**
 * Rejects an oversized or empty input with something the writer can act on.
 * The input is never trimmed to fit: silently shipping half a selection would
 * produce output that looks complete and is not.
 */
export function aiActionInputError(action: AiEditorAction, input: string): string | null {
  if (input.trim().length === 0) {
    if (action.scope === "selection") {
      return t("ai.selectTextFirstDot");
    }
    if (action.scope === "caret") {
      return t("ai.writeBeforeContinuing");
    }
    if (action.emptyInputAllowed === true) {
      return t("ai.sayWhatFor");
    }
    return t("ai.noteEmpty");
  }
  const size = byteLength(input);
  if (size > MAX_AI_ACTION_INPUT_BYTES) {
    return t(action.scope === "selection" ? "ai.selectionTooLarge" : "ai.noteTooLarge", {
      size: size.toLocaleString(formatLocale()),
      limit: MAX_AI_ACTION_INPUT_BYTES.toLocaleString(formatLocale()),
    });
  }
  return null;
}

export function aiActionInstructionError(
  action: AiEditorAction,
  instruction: string,
): string | null {
  const shape = action.instruction;
  if (shape === null) {
    return null;
  }
  const trimmed = instruction.trim();
  if (shape.required && trimmed.length === 0) {
    return t("ai.inputRequired", { label: shape.label });
  }
  const size = byteLength(trimmed);
  if (size > MAX_AI_ACTION_INSTRUCTION_BYTES) {
    return t("ai.inputTooLarge", {
      label: shape.label,
      size: size.toLocaleString(formatLocale()),
      limit: MAX_AI_ACTION_INSTRUCTION_BYTES.toLocaleString(formatLocale()),
    });
  }
  return null;
}

type RefusalInput = {
  state: RendererState;
  noteId: string;
  action: AiEditorAction;
  input: string;
  instruction: string;
  hasModel: boolean;
};

/**
 * @name aiActionRefusal
 * @description Why an editor action may not start, or null when it may. Every
 * run, including a repeat, is checked here against the live state.
 *
 * @example
 * const failure = aiActionRefusal({ state, noteId, action, input, instruction, hasModel });
 */
export function aiActionRefusal({
  state,
  noteId,
  action,
  input,
  instruction,
  hasModel,
}: RefusalInput): string | null {
  if (isWithheldFromAi(state, noteId)) {
    return lockedNoteAiRefusal();
  }
  if (!aiActionOffered(action, state.settings)) {
    return t("ai.calendarOff");
  }
  const instructionIsEnough =
    action.emptyInputAllowed === true && input.trim().length === 0 && instruction.trim().length > 0;
  return (
    (instructionIsEnough ? null : aiActionInputError(action, input)) ??
    aiActionInstructionError(action, instruction) ??
    (hasModel ? null : t("ai.chooseModelFirst"))
  );
}

/**
 * The user prompt exactly as it will be sent. Nothing else is added on the way
 * to the provider, so the preview a writer approves is the payload.
 */
export function aiActionUserPrompt(
  action: AiEditorAction,
  input: string,
  instruction: string,
  context = "",
): string {
  const trimmedInstruction = action.instruction === null ? "" : instruction.trim();
  if (trimmedInstruction.length === 0) {
    return `${input}${context}`;
  }
  return `${action.instruction?.promptLabel}: ${trimmedInstruction}\n\n---\n\n${input}${context}`;
}

type AiActionRequestInput = {
  action: AiEditorAction;
  selection: AiModelSelection;
  systemPrompt: string;
  parameters: PromptParameters;
  input: string;
  instruction: string;
  requestId: string;
  context?: string;
};

export function buildAiActionRequest(input: AiActionRequestInput): AiCompletionRequest {
  return {
    requestId: input.requestId,
    providerId: input.selection.providerId,
    modelId: input.selection.modelId,
    systemPrompt: input.systemPrompt,
    userPrompt: aiActionUserPrompt(input.action, input.input, input.instruction, input.context),
    parameters: {
      maxOutputBytes: input.parameters.maxOutputBytes,
      timeoutMs: AI_ACTION_TIMEOUT_MS,
      retryCount: AI_ACTION_RETRY_COUNT,
      temperatureMillis: input.parameters.temperatureMillis,
      topPMillis: null,
    },
  };
}
