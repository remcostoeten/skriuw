import { useMemo } from "react";
import { StyleSheet, Text, View } from "react-native";
import { formatClock, occurrencesOfDay } from "@skriuw/renderer-core/calendar/layout";
import type { EventOccurrence } from "@skriuw/renderer-core/contracts/workspace";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import type { WorkspaceSession } from "../../bridge/commit";
import { MINIMUM_TOUCH_TARGET } from "../../shell/metrics";
import { PressableScale } from "../../shell/pressable-scale";
import { useTheme } from "../../shell/theme";
import { deviceZone, useCalendarOccurrences, useCalendars } from "./ranges";

type Props = {
  session: WorkspaceSession;
  day: DateKey;
  onOpen: (occurrence: EventOccurrence) => void;
  onAdd: () => void;
};

const DOT: Record<string, string> = {
  gray: "#8b8b94",
  red: "#ef4444",
  orange: "#f97316",
  amber: "#f59e0b",
  green: "#22c55e",
  teal: "#14b8a6",
  blue: "#3b82f6",
  purple: "#a855f7",
  pink: "#ec4899",
};

/**
 * @name DaySchedule
 * @description The events of one day on the phone, all-day ones first, with
 * a control to add one.
 * @example <DaySchedule session={session} day={day} onOpen={open} onAdd={add} />
 */
export function DaySchedule({ session, day, onOpen, onAdd }: Props) {
  const theme = useTheme();
  const zone = deviceZone();
  const occurrences = useCalendarOccurrences(session.bridge, day, shiftDay(day, 1));
  const calendars = useCalendars(session.bridge);
  const colors = useMemo(
    () => new Map(calendars.map((calendar) => [calendar.id, calendar.color])),
    [calendars],
  );
  const rows = useMemo(() => {
    const { allDay, timed } = occurrencesOfDay(occurrences, day, zone);
    return [
      ...allDay.map((occurrence) => ({ occurrence, label: "All day" })),
      ...[...timed]
        .sort((left, right) => left.startMinute - right.startMinute)
        .map((placed) => ({
          occurrence: placed.occurrence,
          label: `${formatClock(placed.startMinute)}–${formatClock(placed.endMinute)}`,
        })),
    ];
  }, [occurrences, day, zone]);

  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text
          accessibilityRole="header"
          style={[styles.heading, { color: theme.color("muted-foreground") }]}
        >
          Schedule
        </Text>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Add an event"
          onPress={onAdd}
          style={styles.add}
        >
          <Text style={[styles.addLabel, { color: theme.color("foreground") }]}>Add event</Text>
        </PressableScale>
      </View>
      {rows.length === 0 ? (
        <Text style={[styles.empty, { color: theme.color("muted-foreground") }]}>No events.</Text>
      ) : (
        rows.map(({ occurrence, label }) => (
          <PressableScale
            key={occurrence.key}
            accessibilityRole="button"
            accessibilityLabel={`${occurrence.title || "Untitled event"}, ${label}`}
            onPress={() => onOpen(occurrence)}
            style={styles.row}
          >
            <View
              style={[
                styles.dot,
                {
                  backgroundColor: DOT[colors.get(occurrence.calendarId) ?? "blue"] ?? DOT["blue"],
                },
              ]}
            />
            <Text style={[styles.time, { color: theme.color("muted-foreground") }]}>{label}</Text>
            <Text numberOfLines={1} style={[styles.title, { color: theme.color("foreground") }]}>
              {occurrence.title || "Untitled event"}
            </Text>
          </PressableScale>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 2 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  heading: { fontSize: 13, fontWeight: "600" },
  add: { minHeight: MINIMUM_TOUCH_TARGET, justifyContent: "center", paddingHorizontal: 8 },
  addLabel: { fontSize: 14 },
  empty: { fontSize: 14, paddingVertical: 6 },
  row: { minHeight: MINIMUM_TOUCH_TARGET, flexDirection: "row", alignItems: "center", gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  time: { width: 96, fontSize: 14, fontVariant: ["tabular-nums"] },
  title: { flex: 1, fontSize: 15 },
});
