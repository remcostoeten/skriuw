import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { announce, useAnnouncement } from "../../shell/announce";
import { AXIS_LOCK_PX } from "../../shell/edge-swipe";
import { plural } from "../../shell/format";
import { tickHaptic } from "../../shell/haptics";
import { ShellIcon } from "../../shell/icons";
import { MINIMUM_TOUCH_TARGET } from "../../shell/metrics";
import { SNAP_BACK_SPRING, STATE_MS } from "../../shell/motion";
import { useTheme } from "../../shell/theme";
import { useWorkspace, useWorkspaceSelector } from "../../shell/workspace-provider";
import { QuickCapture } from "../capture/quick-capture";
import { useCapture } from "../capture/use-capture";
import { ensureJournalEntry, setJournalMood } from "./actions";
import {
  formatDayHeading,
  formatLongDate,
  monthOfKey,
  todayKey,
  type DateKey,
  type MonthKey,
} from "@skriuw/renderer-core/journal/dates";
import { daySwipeStep } from "./day-swipe";
import { GoToDateSheet } from "./go-to-date-sheet";
import { JournalCalendar } from "./journal-calendar";
import { journalNoteIdForDate } from "@skriuw/renderer-core/journal/days";
import {
  sameDateKeySet,
  sameJournalEntries,
  selectEntryDateKeys,
  selectJournalEntries,
  type JournalEntry,
} from "@skriuw/renderer-core/journal/entries";
import { type MoodLevel } from "@skriuw/renderer-core/journal/moods";
import { MoodRow } from "./mood-row";
import { moodTrend } from "@skriuw/renderer-core/journal/mood-trend";
import { MoodTrendStrip } from "./mood-trend-strip";
import {
  JOURNAL_CAPTURE_PARAM,
  JOURNAL_DAY_PARAM,
  journalCaptureRequested,
  journalDayFromParam,
  stepJournalDay,
} from "./navigation";
import { entryExcerpt, onThisDay } from "@skriuw/renderer-core/journal/on-this-day";
import { OnThisDaySection } from "./on-this-day-section";
import { DaySchedule } from "../calendar/day-schedule";
import { EventSheet, type SheetTarget } from "../calendar/event-sheet";
import { PressableScale } from "../../shell/pressable-scale";

type DayEntry = {
  noteId: string | null;
  mood: MoodLevel | null;
  markdown: string;
};

function selectDayEntry(state: RendererState, dateKey: DateKey): DayEntry {
  const noteId = journalNoteIdForDate(state, dateKey);
  if (noteId === null) {
    return { noteId: null, mood: null, markdown: "" };
  }
  const entry = selectJournalEntries(state).find((candidate) => candidate.noteId === noteId);
  return {
    noteId,
    mood: entry?.mood ?? null,
    markdown: state.documents.get(noteId)?.markdown ?? "",
  };
}

function sameDayEntry(left: DayEntry, right: DayEntry): boolean {
  return (
    left.noteId === right.noteId && left.mood === right.mood && left.markdown === right.markdown
  );
}

/** The heading is already the day, so the entry's own title line does not repeat it. */
function entryBody(markdown: string): string {
  return markdown.replace(/^\s*#[^\n]*\n?/, "").trim();
}

/**
 * The journal on the compact shell: one day at a time, with the calendar, the
 * mood row, the thirty-day trend and what the day recalls under it. Every
 * number on the screen is a projection over the hydrated store, so stepping a
 * day is a same-frame update and waits on no I/O (`docs/specs/mobile-app.md`,
 * R-P1).
 *
 * The entry body is rendered as its Markdown until the editor webview is
 * mounted here by Mobile 09; the note it shows and the operations it writes
 * are already the final ones.
 */
const HEADER_FOLLOW = 0.35;
const DAY_ENTER = FadeIn.duration(STATE_MS);

function drainSummary(drain: { written: number; deferred: number }): string {
  const added = drain.written === 1 ? "1 capture added" : `${drain.written} captures added`;
  return drain.deferred > 0 ? `${added}, some still queued` : added;
}

export function JournalView() {
  const theme = useTheme();
  const session = useWorkspace();
  const params = useLocalSearchParams();
  const today = todayKey();
  const day = journalDayFromParam(params[JOURNAL_DAY_PARAM]);
  const captureRequested = journalCaptureRequested(params[JOURNAL_CAPTURE_PARAM]);
  const [month, setMonth] = useState<MonthKey | null>(null);
  const [composing, setComposing] = useState(false);
  const [goingToDate, setGoingToDate] = useState(false);
  const [sheet, setSheet] = useState<SheetTarget | null>(null);
  const { capture, lastDrain } = useCapture(session);
  useAnnouncement(lastDrain === null || lastDrain.written === 0 ? null : drainSummary(lastDrain));

  const entries = useWorkspaceSelector(selectJournalEntries, sameJournalEntries);
  const entryDates = useWorkspaceSelector(selectEntryDateKeys, sameDateKeySet);
  const daySelector = useCallback((state: RendererState) => selectDayEntry(state, day), [day]);
  const dayEntry = useWorkspaceSelector(daySelector, sameDayEntry);
  const trend = useMemo(() => moodTrend(entries, today), [entries, today]);
  const anniversaries = useMemo(() => onThisDay(entries, day), [entries, day]);

  function openDay(key: DateKey): void {
    router.setParams({ [JOURNAL_DAY_PARAM]: key });
    setMonth(monthOfKey(key));
  }

  function step(amount: number): void {
    const next = stepJournalDay(day, { unit: "day", amount }, today);
    openDay(next);
    announce(formatLongDate(next));
  }

  const headerOffset = useSharedValue(0);
  const headerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: headerOffset.get() }],
  }));

  function takeSwipe(dx: number, dy: number): void {
    const taken = daySwipeStep({ x: 0, y: 0, edge: null }, dx, dy);
    if (taken !== 0) {
      tickHaptic();
      step(taken);
    }
  }

  const swipe = usePanGesture({
    activeOffsetX: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    failOffsetY: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    onUpdate: (event) => {
      headerOffset.set(event.translationX * HEADER_FOLLOW);
    },
    onDeactivate: (event) => {
      headerOffset.set(
        withSpring(0, { ...SNAP_BACK_SPRING, velocity: event.velocityX * HEADER_FOLLOW }),
      );
      if (!event.canceled) {
        scheduleOnRN(takeSwipe, event.translationX, event.translationY);
      }
    },
  });

  function writeMood(mood: MoodLevel | null): void {
    setJournalMood(session, ensureJournalEntry(session, day), mood);
  }

  const body = entryBody(dayEntry.markdown);

  return (
    <View style={styles.root}>
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <GestureDetector gesture={swipe}>
          <Animated.View style={[styles.header, headerStyle]}>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Previous day"
              onPress={() => step(-1)}
              style={styles.step}
            >
              <ShellIcon name="back" size={22} color={theme.color("muted-foreground")} />
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={`${formatLongDate(day)}. Go to another date`}
              onPress={() => setGoingToDate(true)}
              style={styles.heading}
            >
              <Text
                accessibilityRole="header"
                style={[styles.headingTitle, { color: theme.color("foreground") }]}
              >
                {formatDayHeading(day, today)}
              </Text>
              <Text style={[styles.headingDate, { color: theme.color("muted-foreground") }]}>
                {formatLongDate(day)}
              </Text>
            </PressableScale>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel="Next day"
              onPress={() => step(1)}
              style={styles.step}
            >
              <ShellIcon name="forward" size={22} color={theme.color("muted-foreground")} />
            </PressableScale>
          </Animated.View>
        </GestureDetector>

        {day === today ? null : (
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="Go to today"
            onPress={() => openDay(today)}
            style={[styles.today, { borderColor: theme.color("border") }]}
          >
            <Text style={[styles.todayLabel, { color: theme.color("muted-foreground") }]}>
              Today
            </Text>
          </PressableScale>
        )}

        <MoodRow mood={dayEntry.mood} onChange={writeMood} />

        <DaySchedule
          session={session}
          day={day}
          onOpen={(occurrence) => setSheet({ kind: "occurrence", occurrence })}
          onAdd={() => setSheet({ kind: "new", day })}
        />

        <Animated.Text
          key={day}
          entering={DAY_ENTER}
          style={[
            styles.body,
            { color: theme.color("foreground", body.length === 0 ? 0.5 : 0.85) },
          ]}
        >
          {body.length === 0 ? "Nothing written yet. Capture something below." : body}
        </Animated.Text>

        {lastDrain === null || lastDrain.written === 0 ? null : (
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.drain, { color: theme.color("muted-foreground") }]}
          >
            {drainSummary(lastDrain)}
          </Text>
        )}

        <OnThisDaySection
          anniversaries={anniversaries}
          excerptOf={(noteId) =>
            entryExcerpt(session.store.getState().documents.get(noteId)?.markdown ?? "")
          }
          onOpenDay={openDay}
        />

        <JournalCalendar
          month={month ?? monthOfKey(day)}
          selected={day}
          entryDates={entryDates}
          onSelectDay={openDay}
          onMonthChange={setMonth}
        />

        <MoodTrendStrip trend={trend} today={today} onSelectDay={openDay} />

        <EntryCount entries={entries} />
      </ScrollView>

      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={`Capture to ${formatDayHeading(day, today).toLowerCase()}`}
        onPress={() => setComposing(true)}
        style={[
          styles.capture,
          { backgroundColor: theme.color("primary"), borderColor: theme.color("primary") },
        ]}
      >
        <ShellIcon name="plus" size={18} color={theme.color("primary-foreground")} />
        <Text style={[styles.captureLabel, { color: theme.color("primary-foreground") }]}>
          Capture
        </Text>
      </PressableScale>

      <QuickCapture
        open={composing || captureRequested}
        dayLabel={formatDayHeading(day, today).toLowerCase()}
        onClose={() => {
          setComposing(false);
          if (captureRequested) {
            router.setParams({ [JOURNAL_CAPTURE_PARAM]: undefined });
          }
        }}
        onCapture={(text) => {
          capture(day, text).catch(session.reportFailure);
        }}
      />
      <EventSheet session={session} target={sheet} onClose={() => setSheet(null)} />
      <GoToDateSheet
        open={goingToDate}
        context={day}
        today={today}
        onClose={() => setGoingToDate(false)}
        onGo={openDay}
      />
    </View>
  );
}

function EntryCount({ entries }: { entries: readonly JournalEntry[] }) {
  const theme = useTheme();
  return (
    <Text style={[styles.count, { color: theme.color("muted-foreground") }]}>
      {plural(entries.length, "entry", "entries")}
    </Text>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  page: {
    gap: 16,
    padding: 16,
    paddingBottom: 96,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
  },
  step: {
    width: MINIMUM_TOUCH_TARGET,
    height: MINIMUM_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: {
    flex: 1,
    minHeight: MINIMUM_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
  },
  headingTitle: {
    fontSize: 20,
    fontWeight: "700",
  },
  headingDate: {
    fontSize: 12,
  },
  today: {
    alignSelf: "center",
    minHeight: MINIMUM_TOUCH_TARGET,
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 20,
  },
  todayLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  body: {
    fontSize: 16,
    lineHeight: 24,
    minHeight: 120,
  },
  drain: {
    fontSize: 12,
  },
  count: {
    fontSize: 12,
    textAlign: "center",
  },
  capture: {
    position: "absolute",
    right: 20,
    bottom: 20,
    height: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 16,
    paddingRight: 20,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  captureLabel: {
    fontSize: 15,
    fontWeight: "600",
  },
});
