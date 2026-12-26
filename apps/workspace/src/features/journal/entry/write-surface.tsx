import type { KeyboardEvent } from "react";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { useT } from "@/shared/i18n/use-t";
import { longDate } from "@/shared/i18n/dates";

type Props = {
  dateKey: DateKey;
  onWrite: () => void;
  onLeave: () => void;
};

function isPaste(event: KeyboardEvent): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "v";
}

function isWriting(event: KeyboardEvent): boolean {
  if (event.key === "Process" || event.nativeEvent.isComposing || isPaste(event)) return true;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  return event.key === "Enter" || event.key.length === 1;
}

export function WriteSurface({ dateKey, onWrite, onLeave }: Props) {
  const t = useT();
  function handleKeyDownCapture(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.blur();
      onLeave();
      return;
    }
    if (!isWriting(event)) return;
    event.stopPropagation();
    if (event.key === "Enter") event.preventDefault();
    onWrite();
  }

  return (
    <div
      role="textbox"
      aria-multiline="true"
      tabIndex={0}
      data-journal-write=""
      aria-label={t("journal.writeAbout", { date: longDate(dateKey) })}
      className="min-h-[var(--entry-min,18rem)] cursor-text text-theme-dim transition-colors duration-150 focus-visible:text-theme-secondary focus-visible:outline-none max-[899px]:min-h-[var(--entry-min,11rem)]"
      onKeyDownCapture={handleKeyDownCapture}
      onMouseDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        onWrite();
      }}
      onClick={onWrite}
    >
      {t("journal.writeAboutThisDay")}
    </div>
  );
}
