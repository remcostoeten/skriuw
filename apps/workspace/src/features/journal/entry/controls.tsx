import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { formatLongDate, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { useToday } from "@/shared/format/use-today";
import { MoreHorizontalIcon } from "@/shared/icons/static";
import { cn } from "@/shared/styling/class-names";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { deleteJournalEntry, setJournalMood } from "../actions";
import { MOOD_LEVELS, MOOD_OPTIONS, type MoodLevel } from "../model";
import { useEntry } from "../views/hooks";
import { MoodDot, iconButton, quietButton } from "../views/parts";
import { WordGoalControl } from "./word-goal-control";

type Props = {
  store: RendererStore;
  dateKey: DateKey;
};

const MOOD_KEY_STEPS: Record<string, number | undefined> = {
  ArrowLeft: -1,
  ArrowUp: -1,
  ArrowRight: 1,
  ArrowDown: 1,
};

function toggleMood(
  store: RendererStore,
  noteId: string | null,
  current: MoodLevel | null,
  next: MoodLevel,
): void {
  if (noteId !== null) setJournalMood(store, noteId, current === next ? null : next);
}

export function MoodRow({ store, dateKey }: Props) {
  const { noteId, mood } = useEntry(store, dateKey);
  const groupRef = useRef<HTMLDivElement>(null);
  const tabStop = mood ?? MOOD_LEVELS[0];

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    const step = MOOD_KEY_STEPS[event.key];
    if (step === undefined || noteId === null || tabStop === undefined) return;
    event.preventDefault();
    const index = MOOD_LEVELS.indexOf(tabStop) + step + MOOD_LEVELS.length;
    const next = MOOD_LEVELS[index % MOOD_LEVELS.length];
    if (next === undefined) return;
    setJournalMood(store, noteId, next);
    groupRef.current?.querySelector<HTMLElement>(`[data-mood="${next}"]`)?.focus();
  }

  return (
    <div
      ref={groupRef}
      role="radiogroup"
      aria-label={`Mood for ${formatLongDate(dateKey)}`}
      className="-ml-2.5 flex flex-wrap"
      onKeyDown={handleKeyDown}
    >
      {MOOD_LEVELS.map((level) => (
        <button
          key={level}
          type="button"
          role="radio"
          data-mood={level}
          aria-checked={mood === level}
          aria-label={MOOD_OPTIONS[level].label}
          disabled={noteId === null}
          tabIndex={level === tabStop ? 0 : -1}
          onClick={() => toggleMood(store, noteId, mood, level)}
          className={cn(quietButton, "gap-2 px-2.5 aria-checked:text-foreground max-[420px]:px-2")}
        >
          <MoodDot
            mood={mood === null || mood === level ? level : null}
            className={cn("transition-colors duration-150", mood === null && "opacity-60")}
          />
          {MOOD_OPTIONS[level].label}
        </button>
      ))}
    </div>
  );
}

export function MoodMenu({ store, dateKey }: Props) {
  const { noteId, mood } = useEntry(store, dateKey);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(quietButton, "-ml-2.5 gap-2")}>
          <MoodDot mood={mood} />
          {mood === null ? "Set mood" : MOOD_OPTIONS[mood].label}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {MOOD_LEVELS.map((level) => (
          <DropdownMenuCheckboxItem
            key={level}
            checked={mood === level}
            onSelect={() => toggleMood(store, noteId, mood, level)}
          >
            <MoodDot mood={level} />
            {MOOD_OPTIONS[level].label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function WordGoal({ store, dateKey }: Props) {
  const today = useToday();
  const { noteId, wordCount } = useEntry(store, dateKey);
  return (
    <WordGoalControl
      store={store}
      noteId={noteId}
      dateKey={dateKey}
      today={today}
      wordCount={wordCount}
    />
  );
}

export function EntryMenu({ store, dateKey }: Props) {
  const { noteId, mood, wordCount } = useEntry(store, dateKey);
  const [armed, setArmed] = useState(false);
  const pendingArm = useRef(false);
  useEffect(() => setArmed(false), [dateKey]);
  if (noteId === null || (wordCount === 0 && mood === null)) return null;
  return (
    <InlineConfirm
      armed={armed}
      onArmedChange={setArmed}
      confirmLabel="Move to trash"
      size="md"
      onConfirm={() => {
        setArmed(false);
        deleteJournalEntry(store, noteId);
      }}
      renderIdle={() => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="Entry actions" className={iconButton}>
              <MoreHorizontalIcon size={16} />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={(event) => {
              if (!pendingArm.current) return;
              pendingArm.current = false;
              event.preventDefault();
              setArmed(true);
            }}
          >
            <DropdownMenuItem
              onSelect={() => {
                pendingArm.current = true;
              }}
            >
              Move to trash
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    />
  );
}
