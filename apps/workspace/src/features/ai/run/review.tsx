import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useState, type ReactNode } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { todayKey } from "@skriuw/renderer-core/journal/dates";
import { formatDueLabel } from "@skriuw/renderer-core/tasks/due-dates";
import { showsToasts } from "@/features/settings/settings-model";
import { trashSubtree } from "@/features/notes/operations";
import type { NoteTarget } from "@/features/editor/note-target";
import {
  appendBoardTransaction,
  parseBoardPlan,
  planBoard,
  removeBoardTransaction,
  type AiBoardPlan,
} from "@/features/ai/actions/board";
import type { AiActionOutcome } from "@/features/ai/actions/catalog";
import { parseEventPlan } from "@/features/ai/actions/event";
import {
  appendLinkPlanTransaction,
  linkCandidates,
  parseLinkPlan,
} from "@/features/ai/actions/links";
import type { AiActionTarget } from "@/features/ai/actions/model";
import { openCalendarDraft, type AiEventDraft } from "@/features/ai/calendar-handoff";
import { lockedNoteAiRefusal, isWithheldFromAi } from "@/features/ai/locked-note";
import { commitOperations } from "@/store/commit";
import { Checkbox } from "@/shared/ui/checkbox";
import { showToast } from "@/shared/ui/toast";

export type AiReview = {
  body: ReactNode;
  error: string | null;
  primaryLabel: string | null;
  apply: (editor: NoteTarget) => string | null;
};

type Props = {
  store: RendererStore;
  outcome: AiActionOutcome;
  requestId: string | null;
  result: string | null;
  target: AiActionTarget;
  getNoteId: () => string | null;
  getNoteTarget: () => NoteTarget | null;
};

/**
 * @name isReviewOutcome
 * @description Whether a reply is structured data shown as a proposal instead
 * of as the text the model sent.
 *
 * @example
 * isReviewOutcome(action.outcome);
 */
export function isReviewOutcome(outcome: AiActionOutcome): boolean {
  return outcome === "board" || outcome === "event" || outcome === "links";
}

function toggled(current: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

function clock(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
}

function eventTime({ startMinute, endMinute }: AiEventDraft): string {
  if (startMinute === null) return t("ai.allDay");
  return endMinute === null
    ? clock(startMinute)
    : t("ai.timeRange", { start: clock(startMinute), end: clock(endMinute) });
}

function eventReview(result: string): AiReview {
  const parsed = parseEventPlan(result, todayKey());
  if (!parsed.ok) {
    return { body: null, error: parsed.message, primaryLabel: null, apply: () => parsed.message };
  }
  const { draft } = parsed;
  return {
    body: (
      <fieldset className="skriuw-run-plan">
        <legend>{t("ai.eventToReview")}</legend>
        <p className="m-0 text-[13px] text-foreground">{draft.title}</p>
        <p className="m-0 text-[12px] text-theme-secondary">
          {draft.day === null ? t("ai.dateToChoose") : formatDueLabel(draft.day, todayKey())}
          {`, ${eventTime(draft)}`}
          {draft.calendarName === null ? "" : `, ${draft.calendarName}`}
        </p>
      </fieldset>
    ),
    error: null,
    primaryLabel: t("ai.reviewEvent"),
    apply: () => (openCalendarDraft(draft) ? null : t("ai.calendarUnavailable")),
  };
}

type BoardProps = {
  plan: AiBoardPlan;
  excluded: ReadonlySet<string>;
  onToggle: (key: string) => void;
};

function BoardProposal({ plan, excluded, onToggle }: BoardProps) {
  const t = useT();
  return (
    <fieldset className="skriuw-run-plan">
      <legend>{t("ai.boardName", { name: plan.name })}</legend>
      {plan.lanes.map((lane) => {
        const cards = plan.cards.filter((card) => card.lane === lane);
        return (
          <div key={lane} role="group" aria-label={lane} className="py-1">
            <p className="m-0 pb-1 text-[11px] font-medium text-theme-secondary">{lane}</p>
            {cards.length === 0 ? (
              <p className="m-0 text-[12px] text-theme-dim">{t("ai.noCards")}</p>
            ) : (
              <ul>
                {cards.map((card) => (
                  <li key={card.key}>
                    <label>
                      <Checkbox
                        checked={!excluded.has(card.key)}
                        onChange={() => onToggle(card.key)}
                      />
                      <span>{card.title}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

export function useAiReview({
  store,
  outcome,
  requestId,
  result,
  target,
  getNoteId,
  getNoteTarget,
}: Props): AiReview | null {
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set());
  const [seenRequestId, setSeenRequestId] = useState(requestId);
  if (seenRequestId !== requestId) {
    setSeenRequestId(requestId);
    setExcluded(new Set());
  }

  if (!isReviewOutcome(outcome)) return null;
  if (result === null) return { body: null, error: null, primaryLabel: null, apply: () => null };
  if (outcome === "event") return eventReview(result);
  if (outcome === "links") return linkReview(result);

  function toggle(key: string): void {
    setExcluded((current) => toggled(current, key));
  }

  function undoBoard(folderId: string, path: string): void {
    if (store.getState().nodes.has(folderId)) trashSubtree(store, folderId);
    const editor = getNoteId() === target.noteId ? getNoteTarget() : null;
    const transaction = editor === null ? null : removeBoardTransaction(editor.state, path);
    if (editor !== null && transaction !== null) editor.dispatch(transaction);
  }

  function createBoard(plan: AiBoardPlan, editor: NoteTarget): string | null {
    const state = store.getState();
    if (isWithheldFromAi(state, target.noteId)) return lockedNoteAiRefusal();
    const write = planBoard(state, plan, excluded, target.noteId, Date.now(), () =>
      crypto.randomUUID(),
    );
    if (write.status === "refused") return write.message;
    void commitOperations(store, write.operations).catch((error) => {
      console.error("board creation rejected", error);
      showToast({ message: t("ai.boardSaveFailed") });
    });
    editor.dispatch(appendBoardTransaction(editor.state, write.path));
    if (showsToasts(store.getState().settings)) {
      showToast({
        message: t("ai.boardCreated", { title: write.title }),
        action: { label: t("ai.undo"), run: () => undoBoard(write.folderId, write.path) },
      });
    }
    return null;
  }

  function linkReview(reply: string): AiReview {
    const state = store.getState();
    const candidates = linkCandidates(state, target.noteId, target.input);
    const parsed = parseLinkPlan(reply, candidates);
    if (!parsed.ok) {
      return { body: null, error: parsed.message, primaryLabel: null, apply: () => parsed.message };
    }
    const chosen = parsed.links.filter((note) => !excluded.has(note.noteId));
    return {
      body: (
        <fieldset className="skriuw-run-plan">
          <legend>{t("ai.linksFrom", { count: candidates.length })}</legend>
          <ul>
            {parsed.links.map((note) => (
              <li key={note.noteId}>
                <label>
                  <Checkbox
                    checked={!excluded.has(note.noteId)}
                    onChange={() => toggle(note.noteId)}
                  />
                  <span>{note.title}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ),
      error: null,
      primaryLabel: t("ai.addLinks", { count: chosen.length }),
      apply: (editor) => {
        if (chosen.length === 0) return t("ai.chooseLink");
        editor.dispatch(appendLinkPlanTransaction(editor.state, chosen));
        return null;
      },
    };
  }

  const parsed = parseBoardPlan(result);
  if (!parsed.ok) {
    return { body: null, error: parsed.message, primaryLabel: null, apply: () => parsed.message };
  }
  const count = parsed.plan.cards.filter((card) => !excluded.has(card.key)).length;
  return {
    body: <BoardProposal plan={parsed.plan} excluded={excluded} onToggle={toggle} />,
    error: null,
    primaryLabel: t("ai.createBoard", { count }),
    apply: (editor) => createBoard(parsed.plan, editor),
  };
}
