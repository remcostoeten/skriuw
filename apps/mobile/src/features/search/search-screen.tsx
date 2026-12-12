import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect } from "react";
import { FlatList, StyleSheet, Text, TextInput, View } from "react-native";
import type { SearchHit } from "@skriuw/renderer-core/contracts/workspace";
import { announce } from "../../shell/announce";
import { MINIMUM_TOUCH_TARGET } from "../../shell/metrics";
import { useTheme } from "../../shell/theme";
import { QUERY_PARAM, firstParam, searchHref } from "../../shell/navigation";
import { openNote } from "../../shell/open-note";
import { useWorkspace } from "../../shell/workspace-provider";
import { describeSearchIndex } from "./index-status";
import { SavedSearchBar } from "./saved/saved-search-bar";
import { SearchResultRow } from "./results/search-result-row";
import type { SearchPlanStatus } from "@skriuw/renderer-core/search/search-plan";
import { setSearchSaved } from "./saved/saved-searches";
import { useWorkspaceSearch } from "./run/use-search";
import { PressableScale } from "../../shell/pressable-scale";

function hitKey(hit: SearchHit): string {
  return hit.noteId;
}

export function SearchScreen() {
  const theme = useTheme();
  const session = useWorkspace();
  const routeQuery = firstParam(useLocalSearchParams()[QUERY_PARAM]) ?? "";
  const search = useWorkspaceSearch(routeQuery);
  const { query, setQuery } = search;

  useEffect(() => {
    if (query !== routeQuery) {
      router.setParams({ [QUERY_PARAM]: query });
    }
  }, [query, routeQuery]);

  const openHit = useCallback(
    (noteId: string) => openNote(session.store, noteId, searchHref(query)),
    [query, session.store],
  );

  const removeSaved = useCallback(
    (query: string) => {
      setSearchSaved(session, query, false).catch(session.reportFailure);
    },
    [session],
  );

  const indexLine = search.index === null ? null : describeSearchIndex(search.index);
  const outcome = search.outcome;
  const canSave = search.query.trim().length > 0;

  return (
    <View style={styles.root}>
      <View style={styles.field}>
        <TextInput
          accessibilityLabel="Search notes"
          autoFocus={routeQuery.length === 0}
          autoCapitalize="none"
          autoCorrect={false}
          onChangeText={setQuery}
          placeholder="Search notes, #tag, $person"
          placeholderTextColor={theme.color("muted-foreground")}
          returnKeyType="search"
          style={[
            styles.input,
            {
              backgroundColor: theme.color("input"),
              borderColor: theme.color("border"),
              color: theme.color("foreground"),
            },
          ]}
          value={search.query}
        />
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={search.isQuerySaved ? "Remove saved search" : "Save this search"}
          accessibilityState={{ disabled: !canSave, selected: search.isQuerySaved }}
          disabled={!canSave}
          onPress={search.toggleSaved}
          style={styles.saveControl}
        >
          <Text
            style={[styles.saveLabel, { color: theme.color("foreground", canSave ? 0.9 : 0.35) }]}
          >
            {search.isQuerySaved ? "Saved" : "Save"}
          </Text>
        </PressableScale>
      </View>

      <SavedSearchBar
        queries={search.saved.queries}
        activeQuery={search.query}
        onApply={setQuery}
        onRemove={removeSaved}
      />

      {search.saved.error === null ? null : <Notice tone="destructive" text={search.saved.error} />}
      {indexLine === null ? null : <Notice tone="muted" text={indexLine} />}
      {search.failure === null ? null : <Notice tone="destructive" text={search.failure} />}
      {outcome?.problems.map((problem) => (
        <Notice key={problem} tone="destructive" text={problem} />
      ))}

      <FlatList
        data={outcome?.hits ?? []}
        keyExtractor={hitKey}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <EmptyState
            failed={search.failure !== null}
            query={search.query}
            running={search.running}
            status={outcome?.status ?? "idle"}
          />
        }
        renderItem={({ item }) => <SearchResultRow hit={item} onOpen={openHit} />}
      />
    </View>
  );
}

type NoticeProps = {
  tone: "muted" | "destructive";
  text: string;
};

const NOTICE_SETTLE_MS = 600;

function Notice({ tone, text }: NoticeProps) {
  const theme = useTheme();

  useEffect(() => {
    const timer = setTimeout(() => announce(text), NOTICE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [text]);

  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityRole={tone === "destructive" ? "alert" : "text"}
      style={[
        styles.notice,
        { color: theme.color(tone === "muted" ? "muted-foreground" : "destructive") },
      ]}
    >
      {text}
    </Text>
  );
}

type EmptyStateProps = {
  failed: boolean;
  query: string;
  running: boolean;
  status: SearchPlanStatus;
};

function EmptyState({ failed, query, running, status }: EmptyStateProps) {
  const theme = useTheme();

  if (failed || status === "blocked") {
    return null;
  }
  const message =
    status === "idle"
      ? query.trim().length === 0
        ? "Search the workspace by text, by #tag, or by $person."
        : "Keep typing. Full-text search starts at two characters."
      : running
        ? "Searching…"
        : `No notes match “${query.trim()}”.`;

  return <Text style={[styles.empty, { color: theme.color("muted-foreground") }]}>{message}</Text>;
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    minHeight: 0,
  },
  field: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
  },
  input: {
    flex: 1,
    minWidth: 0,
    height: MINIMUM_TOUCH_TARGET,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 15,
  },
  saveControl: {
    minWidth: MINIMUM_TOUCH_TARGET,
    height: MINIMUM_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  saveLabel: {
    fontSize: 14,
    fontWeight: "600",
  },
  notice: {
    fontSize: 13,
    lineHeight: 18,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  empty: {
    fontSize: 14,
    lineHeight: 20,
    paddingHorizontal: 16,
    paddingTop: 24,
    textAlign: "center",
  },
});
