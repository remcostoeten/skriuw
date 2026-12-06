import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { PickerProps } from "./picker-props";

export function Picker({ names, current, onSelect, onReplay }: PickerProps) {
  const insets = useSafeAreaInsets();
  return (
    <View accessibilityLabel="Prototype variants" style={[styles.picker, { top: insets.top + 14 }]}>
      {names.map((name, index) => (
        <Pressable
          key={name}
          accessibilityRole="button"
          accessibilityState={{ selected: index === current }}
          hitSlop={{ top: 8, bottom: 8 }}
          onPress={() => onSelect(index)}
          style={[styles.item, index === current ? styles.active : null]}
        >
          <Text style={index === current ? styles.activeText : styles.text}>{name}</Text>
        </Pressable>
      ))}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Replay animation"
        hitSlop={8}
        onPress={onReplay}
        style={styles.item}
      >
        <Text style={styles.text}>↻</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  picker: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    gap: 2,
    padding: 4,
    borderRadius: 999,
    backgroundColor: "rgba(10, 10, 10, 0.82)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255, 255, 255, 0.08)",
  },
  item: { height: 28, justifyContent: "center", paddingHorizontal: 12, borderRadius: 999 },
  active: { backgroundColor: "rgba(255, 255, 255, 0.12)" },
  text: { fontSize: 13, color: "rgba(255, 255, 255, 0.55)" },
  activeText: { fontSize: 13, color: "#fff" },
});
