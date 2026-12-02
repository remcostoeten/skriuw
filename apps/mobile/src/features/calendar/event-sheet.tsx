import { useEffect, useState } from "react";
import { StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type {
  CalendarEvent,
  EventOccurrence,
  WorkspaceOperation,
} from "@skriuw/renderer-core/contracts/workspace";
import {
  createEventOperations,
  DEFAULT_CALENDAR_ID,
  deleteEventOperations,
  deleteOneDateOperations,
  draftFromOccurrence,
  newEventDraft,
  updateAllDatesOperations,
  updateEventOperations,
  updateOneDateOperations,
  validateDraft,
  type EventDraft,
  type EventRepeat,
} from "@skriuw/renderer-core/calendar/editing";
import { commitOperations, type WorkspaceSession } from "../../bridge/commit";
import { BottomSheet } from "../../shell/bottom-sheet";
import { MINIMUM_TOUCH_TARGET } from "../../shell/metrics";
import { PressableScale } from "../../shell/pressable-scale";
import { useTheme } from "../../shell/theme";
import { calendarRangesOf, deviceZone, useCalendars } from "./ranges";

export type SheetTarget =
  | { kind: "new"; day: string }
  | { kind: "occurrence"; occurrence: EventOccurrence };

type Props = {
  session: WorkspaceSession;
  target: SheetTarget | null;
  onClose: () => void;
};

type Loaded = { master: CalendarEvent | null; current: CalendarEvent | null };

const REPEATS: { value: EventRepeat; label: string }[] = [
  { value: "none", label: "Once" },
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "yearly", label: "Yearly" },
];

function newId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadRows(session: WorkspaceSession, occurrence: EventOccurrence): Promise<Loaded> {
  const masterId = occurrence.seriesId ?? occurrence.eventId;
  const detail = await session.bridge.readCalendarEvent(masterId);
  const current =
    occurrence.eventId === masterId
      ? (detail?.event ?? null)
      : (detail?.overrides.find((row) => row.id === occurrence.eventId) ?? null);
  return { master: detail?.event ?? null, current };
}

function Action({
  label,
  onPress,
  primary = false,
  danger = false,
}: {
  label: string;
  onPress: () => void;
  primary?: boolean;
  danger?: boolean;
}) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[
        styles.action,
        {
          borderColor: theme.color(primary ? "primary" : "border"),
          backgroundColor: primary ? theme.color("primary") : "transparent",
        },
      ]}
    >
      <Text
        style={[
          styles.actionLabel,
          {
            color: primary
              ? theme.color("primary-foreground")
              : danger
                ? theme.color("destructive")
                : theme.color("foreground"),
          },
        ]}
      >
        {label}
      </Text>
    </PressableScale>
  );
}

/**
 * @name EventSheet
 * @description Adds, edits or deletes a local event on the phone. A date of
 * a repeating event can be changed or deleted alone or with every date.
 * @example <EventSheet session={session} target={{ kind: "new", day }} onClose={close} />
 */
export function EventSheet({ session, target, onClose }: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const calendars = useCalendars(session.bridge);
  const zone = deviceZone();
  const [draft, setDraft] = useState<EventDraft | null>(null);
  const [loaded, setLoaded] = useState<Loaded>({ master: null, current: null });
  const [error, setError] = useState<string | null>(null);
  const occurrence = target?.kind === "occurrence" ? target.occurrence : null;
  const recurring = occurrence?.seriesId != null;
  const editable = occurrence === null || occurrence.editable;

  useEffect(() => {
    setError(null);
    if (target === null) return;
    if (target.kind === "new") {
      const calendar = calendars.find((item) => item.kind === "local")?.id ?? DEFAULT_CALENDAR_ID;
      setDraft(newEventDraft(target.day, 9, calendar, zone));
      setLoaded({ master: null, current: null });
      return;
    }
    let live = true;
    setDraft(null);
    void loadRows(session, target.occurrence).then(
      (rows) => {
        if (!live) return;
        setLoaded(rows);
        setDraft(
          draftFromOccurrence(
            target.occurrence,
            rows.master,
            zone,
            rows.current?.details.description ?? rows.master?.details.description ?? "",
          ),
        );
      },
      (failure: unknown) => live && setError(String(failure)),
    );
    return () => {
      live = false;
    };
  }, [target, session, zone, calendars]);

  function update(change: Partial<EventDraft>): void {
    setDraft((current) => (current ? { ...current, ...change } : current));
    setError(null);
  }

  function run(operations: WorkspaceOperation[]): void {
    if (operations.length === 0) {
      onClose();
      return;
    }
    onClose();
    void commitOperations(session, operations)
      .catch(() => undefined)
      .finally(() => calendarRangesOf(session.bridge).invalidate());
  }

  function save(scope: "one" | "all"): void {
    if (draft === null) return;
    const problem = validateDraft(draft);
    if (problem) {
      setError(problem);
      return;
    }
    const now = Date.now();
    if (target?.kind === "new") {
      run(
        createEventOperations(
          draft,
          calendars.filter((item) => item.kind === "local"),
          newId(),
          now,
        ),
      );
      return;
    }
    const { master, current } = loaded;
    if (master === null || occurrence === null) return;
    if (!recurring) run(updateEventOperations(master, draft, now));
    else if (scope === "one")
      run(updateOneDateOperations(master, current, occurrence, draft, newId(), now));
    else run(updateAllDatesOperations(master, occurrence, draft, now));
  }

  function remove(scope: "one" | "all"): void {
    const { master, current } = loaded;
    if (master === null || occurrence === null) return;
    const now = Date.now();
    run(
      recurring && scope === "one"
        ? deleteOneDateOperations(master, current, occurrence, newId(), now)
        : deleteEventOperations(master.id, now),
    );
  }

  const field = [
    styles.field,
    {
      color: theme.color("foreground"),
      backgroundColor: theme.color("input"),
      borderColor: theme.color("border"),
    },
  ];

  return (
    <BottomSheet open={target !== null} dismissLabel="Close the event" onClose={onClose}>
      <View
        accessibilityViewIsModal
        style={[
          styles.panel,
          {
            paddingBottom: insets.bottom + 12,
            backgroundColor: theme.color("popover"),
            borderColor: theme.color("border"),
          },
        ]}
      >
        <Text
          accessibilityRole="header"
          style={[styles.title, { color: theme.color("popover-foreground") }]}
        >
          {target?.kind === "new" ? "New event" : recurring ? "Repeating event" : "Event"}
        </Text>
        {draft === null ? (
          <Text style={{ color: theme.color("muted-foreground") }}>{error ?? "Loading…"}</Text>
        ) : (
          <>
            <TextInput
              accessibilityLabel="Title"
              value={draft.title}
              editable={editable}
              onChangeText={(title) => update({ title })}
              placeholder="Title"
              placeholderTextColor={theme.color("muted-foreground")}
              style={field}
            />
            <View style={styles.row}>
              <Text style={[styles.label, { color: theme.color("foreground") }]}>All day</Text>
              <Switch
                accessibilityLabel="All day"
                value={draft.allDay}
                disabled={!editable || recurring}
                onValueChange={(allDay) => update({ allDay })}
              />
            </View>
            {draft.allDay ? null : (
              <View style={styles.row}>
                <TextInput
                  accessibilityLabel="Starts at"
                  value={draft.startTime}
                  editable={editable}
                  keyboardType="numbers-and-punctuation"
                  onChangeText={(startTime) => update({ startTime })}
                  style={[field, styles.time]}
                />
                <Text style={{ color: theme.color("muted-foreground") }}>to</Text>
                <TextInput
                  accessibilityLabel="Ends at"
                  value={draft.endTime}
                  editable={editable}
                  keyboardType="numbers-and-punctuation"
                  onChangeText={(endTime) => update({ endTime })}
                  style={[field, styles.time]}
                />
              </View>
            )}
            {recurring || !editable ? null : (
              <View style={styles.chips}>
                {REPEATS.map((repeat) => (
                  <PressableScale
                    key={repeat.value}
                    accessibilityRole="button"
                    accessibilityState={{ selected: draft.repeat === repeat.value }}
                    accessibilityLabel={repeat.label}
                    onPress={() => update({ repeat: repeat.value })}
                    style={[
                      styles.chip,
                      {
                        borderColor: theme.color("border"),
                        backgroundColor:
                          draft.repeat === repeat.value ? theme.color("accent") : "transparent",
                      },
                    ]}
                  >
                    <Text style={{ color: theme.color("foreground"), fontSize: 13 }}>
                      {repeat.label}
                    </Text>
                  </PressableScale>
                ))}
              </View>
            )}
            <TextInput
              accessibilityLabel="Location"
              value={draft.location}
              editable={editable}
              onChangeText={(location) => update({ location })}
              placeholder="Location"
              placeholderTextColor={theme.color("muted-foreground")}
              style={field}
            />
            {error ? <Text style={{ color: theme.color("destructive") }}>{error}</Text> : null}
            {editable ? (
              <View style={styles.actions}>
                {recurring ? (
                  <>
                    <Action label="Save this date" primary onPress={() => save("one")} />
                    <Action label="Save all dates" onPress={() => save("all")} />
                  </>
                ) : (
                  <Action label="Save" primary onPress={() => save("all")} />
                )}
              </View>
            ) : (
              <Text style={{ color: theme.color("muted-foreground") }}>
                This calendar is read-only.
              </Text>
            )}
            {editable && target?.kind === "occurrence" ? (
              <View style={styles.actions}>
                {recurring ? (
                  <>
                    <Action label="Delete this date" danger onPress={() => remove("one")} />
                    <Action label="Delete all dates" danger onPress={() => remove("all")} />
                  </>
                ) : (
                  <Action label="Delete" danger onPress={() => remove("all")} />
                )}
              </View>
            ) : null}
          </>
        )}
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: 12,
    padding: 16,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 15, fontWeight: "600" },
  field: {
    minHeight: MINIMUM_TOUCH_TARGET,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    fontSize: 16,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 10, justifyContent: "space-between" },
  label: { fontSize: 15 },
  time: { flex: 1, textAlign: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
  },
  actions: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 10 },
  action: {
    minHeight: MINIMUM_TOUCH_TARGET,
    minWidth: 96,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
  },
  actionLabel: { fontSize: 15, fontWeight: "600" },
});
