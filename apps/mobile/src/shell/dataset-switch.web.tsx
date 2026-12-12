import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { DATASETS, type DatasetId } from "./dataset";
import { chooseDataset, selectedDataset } from "./dataset-selection";

export function DatasetSwitch() {
  const [current, setCurrent] = useState<DatasetId>("demo");

  useEffect(() => setCurrent(selectedDataset()), []);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="radiogroup"
      accessibilityLabel="Preview data"
      style={styles.track}
      contentContainerStyle={styles.content}
    >
      {DATASETS.map((dataset) => (
        <Pressable
          key={dataset.id}
          accessibilityRole="radio"
          accessibilityLabel={dataset.label}
          accessibilityState={{ checked: dataset.id === current }}
          onPress={() => chooseDataset(dataset.id)}
          style={[styles.segment, dataset.id === current ? styles.active : null]}
        >
          <Text style={styles.label}>{dataset.label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  track: { flexGrow: 0, flexShrink: 0, backgroundColor: "#d4d4d4" },
  content: { flexGrow: 1, justifyContent: "center", gap: 2, padding: 4 },
  segment: { minHeight: 32, justifyContent: "center", paddingHorizontal: 10, borderRadius: 16 },
  active: { backgroundColor: "#fff" },
  label: { fontSize: 12, fontWeight: "500", color: "#1a1a1a" },
});
