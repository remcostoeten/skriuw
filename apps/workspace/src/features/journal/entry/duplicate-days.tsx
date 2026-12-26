import { useId, useRef, useState } from "react";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { selectJournalDays } from "@skriuw/renderer-core/journal/days";
import { entryFirstLine } from "@skriuw/renderer-core/journal/first-line";
import { entryExcerpt } from "@skriuw/renderer-core/journal/on-this-day";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { showToast } from "@/shared/ui/toast";
import {
  mergeJournalDay,
  mergeRefusal,
  undoDayMerge,
  type DayMerge,
  type MergeRefusal,
} from "../merge-day";
import { wordCountText } from "../text";
import { quietButton } from "../views/parts";

const REFUSALS: Record<MergeRefusal, string> = {
  get locked() {
    return t("journal.unlockToMerge");
  },
  get ink() {
    return t("journal.inkWouldBeLost");
  },
  get changed() {
    return t("journal.changedWhileMerging");
  },
  get unreadable() {
    return t("journal.updateToMerge");
  },
};

const NO_EXTRAS: readonly string[] = [];

type DuplicateDaysProps = {
  store: RendererStore;
  dateKey: DateKey;
};

export function DuplicateDays({ store, dateKey }: DuplicateDaysProps) {
  const t = useT();
  const headingId = useId();
  const extraIds = useRendererSelector(
    store,
    (state) => selectJournalDays(state).get(dateKey)?.extraIds ?? NO_EXTRAS,
  );
  if (extraIds.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="mt-8">
      <h2 id={headingId} className="m-0 text-[12px] font-normal text-theme-secondary">
        {t("journal.alsoWritten")}
      </h2>
      <ul className="m-0 mt-2 list-none p-0">
        {extraIds.map((id) => (
          <ExtraPage key={id} store={store} dateKey={dateKey} extraId={id} />
        ))}
      </ul>
    </section>
  );
}

function reportRejection(error: unknown): void {
  console.error("merging journal pages rejected", error);
}

function offerUndo(store: RendererStore, merge: DayMerge): void {
  function undo(): void {
    undoDayMerge(store, merge).then((undone) => {
      if (undone) return;
      showToast({ message: t("journal.dayChangedSince") });
    }, reportRejection);
  }
  showToast({
    message: t("journal.mergedIntoDay"),
    action: { label: t("journal.undo"), run: undo },
  });
}

type ExtraPageProps = DuplicateDaysProps & {
  extraId: string;
};

function ExtraPage({ store, dateKey, extraId }: ExtraPageProps) {
  const t = useT();
  const document = useRendererSelector(store, (state) => state.documents.get(extraId));
  const blocked = useRendererSelector(store, (state) => {
    const day = selectJournalDays(state).get(dateKey);
    return day ? mergeRefusal(state, { primaryId: day.primaryId, extraId }) : null;
  });
  const [failed, setFailed] = useState<MergeRefusal | null>(null);
  const [armed, setArmed] = useState(false);
  const [open, setOpen] = useState(false);
  const row = useRef<HTMLLIElement>(null);
  const merging = useRef(false);
  const sealed = (document?.sealed ?? null) !== null;
  const markdown = sealed ? "" : (document?.markdown ?? "");
  const refusal = blocked ?? failed;

  function changeArmed(next: boolean): void {
    const cancelled = armed && !next && row.current?.contains(globalThis.document.activeElement);
    setArmed(next);
    if (!cancelled) return;
    // The resting button returns only after the exit animation.
    window.setTimeout(() => row.current?.querySelector<HTMLElement>("[data-merge]")?.focus(), 200);
  }

  function merge(): void {
    if (merging.current) return;
    merging.current = true;
    setArmed(false);
    mergeJournalDay(store, dateKey, extraId)
      .then((result) => {
        if (result.ok) offerUndo(store, result.merge);
        else setFailed(result.refusal);
      })
      .catch((error: unknown) => {
        reportRejection(error);
        setFailed("changed");
      })
      .finally(() => {
        merging.current = false;
      });
  }

  return (
    <li ref={row} className="py-1 text-[13px]">
      <div className="flex min-h-8 flex-wrap items-center gap-x-3">
        <span className="min-w-0 flex-1 truncate">
          {entryFirstLine(markdown) ||
            (sealed ? t("journal.lockedPage") : t("journal.nothingWritten"))}
        </span>
        <span className="text-theme-secondary">{wordCountText(document?.wordCount ?? 0)}</span>
        {refusal !== null ? (
          <span role="status" className="text-theme-secondary">
            {REFUSALS[refusal]}
          </span>
        ) : (
          <InlineConfirm
            armed={armed}
            onArmedChange={changeArmed}
            message={t("journal.mergeConfirm")}
            messagePlacement="stacked"
            confirmLabel={t("journal.merge")}
            onConfirm={merge}
            renderIdle={(arm) => (
              <span className="flex">
                <button
                  type="button"
                  aria-expanded={open}
                  className={quietButton}
                  onClick={() => setOpen(!open)}
                >
                  {t("journal.open")}
                </button>
                <button type="button" data-merge="" className={quietButton} onClick={arm}>
                  {t("journal.merge")}
                </button>
              </span>
            )}
          />
        )}
      </div>
      {open && !sealed && (
        <p className="m-0 mt-1 text-theme-secondary">
          {entryExcerpt(markdown) || t("journal.nothingWritten")}
        </p>
      )}
    </li>
  );
}
