import { router, type Href } from "expo-router";
import { useMemo } from "react";
import { FlatList, StyleSheet, Text, View } from "react-native";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { useChrome } from "../../shell/chrome";
import { destinationForRoute, type ShellRoute } from "../../shell/destinations";
import { HOME_PATH } from "../../shell/navigation";
import { useTheme } from "../../shell/theme";
import { useWorkspaceSelector } from "../../shell/workspace-provider";
import { MOOD_OPTIONS } from "../journal/model";
import {
  hasOverdueSelector,
  homeHeading,
  homeSectionsEqual,
  selectHomeSections,
  tasksDueSelector,
  todayEntriesEqual,
  todayEntrySelector,
  type HomeSections,
} from "./home-model";
import { ListRow } from "./list-row";
import { NodeRow } from "./node-row";
import { useToday } from "./use-today";

const LIBRARY: readonly ShellRoute[] = ["tags", "people", "trash"];

type HomeItem =
  | { kind: "heading"; key: string; title: string }
  | { kind: "empty"; key: string }
  | { kind: "node"; key: string; id: string; first: boolean; last: boolean };

function section(title: string, ids: readonly string[]): HomeItem[] {
  if (ids.length === 0) return [];
  return [
    { kind: "heading", key: title, title },
    ...ids.map((id, index) => ({
      kind: "node" as const,
      key: `${title}:${id}`,
      id,
      first: index === 0,
      last: index === ids.length - 1,
    })),
  ];
}

function homeItems({ pinned, recent, folders }: HomeSections): HomeItem[] {
  const items = [
    ...section("Pinned", pinned),
    ...section("Recent", recent),
    ...section("Folders", folders),
  ];
  return items.length === 0 ? [{ kind: "empty", key: "empty" }] : items;
}

function itemKey(item: HomeItem): string {
  return item.key;
}

export function HomeView() {
  const theme = useTheme();
  const today = useToday();
  const sections = useWorkspaceSelector(selectHomeSections, homeSectionsEqual);
  const items = useMemo(() => homeItems(sections), [sections]);
  return (
    <FlatList
      data={items}
      keyExtractor={itemKey}
      contentContainerStyle={styles.page}
      ListHeaderComponent={<TodayCard today={today} />}
      ListFooterComponent={<Library />}
      renderItem={({ item }) => {
        if (item.kind === "heading") return <SectionHeading title={item.title} />;
        if (item.kind === "empty") {
          return (
            <Text style={[styles.empty, { color: theme.color("muted-foreground") }]}>
              No notes yet. Tap the plus to write one.
            </Text>
          );
        }
        return (
          <NodeRow
            id={item.id}
            from={HOME_PATH}
            today={today}
            first={item.first}
            last={item.last}
          />
        );
      }}
    />
  );
}

function SectionHeading({ title }: { title: string }) {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={[styles.section, { color: theme.color("muted-foreground") }]}
    >
      {title}
    </Text>
  );
}

function TodayCard({ today }: { today: DateKey }) {
  const theme = useTheme();
  const select = useMemo(() => todayEntrySelector(today), [today]);
  const entry = useWorkspaceSelector(select, todayEntriesEqual);
  const tasksDue = useWorkspaceSelector(useMemo(() => tasksDueSelector(today), [today]));
  const hasOverdue = useWorkspaceSelector(useMemo(() => hasOverdueSelector(today), [today]));
  return (
    <View>
      <Text accessibilityRole="header" style={[styles.title, { color: theme.color("foreground") }]}>
        {homeHeading(today)}
      </Text>
      <ListRow
        icon="journal"
        title="Journal"
        detail={entry.locked ? "Locked" : entry.excerpt || "Nothing written today"}
        trailing={entry.mood === null ? undefined : MOOD_OPTIONS[entry.mood].label}
        first
        last={false}
        opensList
        onPress={() => router.replace(destinationForRoute("journal").path as Href)}
      />
      <ListRow
        icon="tasks"
        iconColor={hasOverdue ? "destructive" : "muted-foreground"}
        title="Tasks"
        detail={tasksDue}
        first={false}
        last
        opensList
        onPress={() => router.replace(destinationForRoute("tasks").path as Href)}
      />
    </View>
  );
}

function Library() {
  const chrome = useChrome();
  return (
    <View>
      <SectionHeading title="Library" />
      <ListRow
        icon="notes"
        title="All notes"
        first
        last={false}
        opensList
        onPress={() => chrome.openSheet("tree")}
      />
      {LIBRARY.map((route, index) => {
        const destination = destinationForRoute(route);
        return (
          <ListRow
            key={route}
            icon={destination.icon}
            title={destination.label}
            first={false}
            last={index === LIBRARY.length - 1}
            opensList
            onPress={() => router.replace(destination.path as Href)}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: 12, paddingBottom: 32 },
  title: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    fontSize: 30,
    lineHeight: 36,
    fontWeight: "700",
    letterSpacing: -0.5,
  },
  section: {
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 8,
    fontSize: 14,
    fontWeight: "600",
  },
  empty: { paddingHorizontal: 16, paddingTop: 24, fontSize: 15, lineHeight: 21 },
});
