import { useLocalSearchParams } from "expo-router";
import { useCallback } from "react";
import { FlatList, StyleSheet, Text } from "react-native";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { FOLDER_PARAM, firstParam, folderHref } from "../../shell/navigation";
import { useTheme } from "../../shell/theme";
import { idListsEqual } from "../../shell/tree-model";
import { useWorkspaceSelector } from "../../shell/workspace-provider";
import { NodeRow } from "./node-row";
import { useToday } from "./use-today";

const NO_IDS: readonly string[] = [];

function identity(id: string): string {
  return id;
}

export function FolderView() {
  const theme = useTheme();
  const today = useToday();
  const id = firstParam(useLocalSearchParams()[FOLDER_PARAM]) ?? "";
  const selectTitle = useCallback(
    (state: RendererState) => state.nodes.get(id)?.title ?? null,
    [id],
  );
  const selectIds = useCallback(
    (state: RendererState) => state.childrenByParent.get(id) ?? NO_IDS,
    [id],
  );
  const title = useWorkspaceSelector(selectTitle);
  const ids = useWorkspaceSelector(selectIds, idListsEqual);
  return (
    <FlatList
      data={ids}
      keyExtractor={identity}
      contentContainerStyle={styles.page}
      ListHeaderComponent={
        <Text
          accessibilityRole="header"
          numberOfLines={3}
          style={[styles.title, { color: theme.color("foreground") }]}
        >
          {title ?? "Folder not found"}
        </Text>
      }
      ListEmptyComponent={
        <Text style={[styles.empty, { color: theme.color("muted-foreground") }]}>
          {title === null
            ? "It may have been moved to the trash."
            : "This folder is empty. Tap the plus to add a note."}
        </Text>
      }
      renderItem={({ item, index }) => (
        <NodeRow
          id={item}
          from={folderHref(id)}
          today={today}
          first={index === 0}
          last={index === ids.length - 1}
        />
      )}
    />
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
  empty: { paddingHorizontal: 16, fontSize: 15, lineHeight: 21 },
});
