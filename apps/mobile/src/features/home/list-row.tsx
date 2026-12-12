import { StyleSheet, Text, View } from "react-native";
import type { TokenName } from "@skriuw/theme/tokens";
import type { ShellIconName } from "../../shell/destinations";
import { singleLine } from "../../shell/format";
import { ShellIcon } from "../../shell/icons";
import { MINIMUM_TOUCH_TARGET } from "../../shell/metrics";
import { PressableDim } from "../../shell/pressable-dim";
import { useTheme } from "../../shell/theme";

type Props = {
  title: string;
  detail?: string;
  trailing?: string;
  icon?: ShellIconName;
  iconColor?: TokenName;
  first: boolean;
  last: boolean;
  opensList?: boolean;
  onPress: () => void;
};

export function ListRow({
  title,
  detail,
  trailing,
  icon,
  iconColor = "muted-foreground",
  first,
  last,
  opensList = false,
  onPress,
}: Props) {
  const theme = useTheme();
  const muted = theme.color("muted-foreground");
  const name = singleLine(title).trim() || "Untitled";
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: theme.color("secondary", 0.55) },
        first ? styles.first : null,
        last ? styles.last : null,
      ]}
    >
      <PressableDim
        accessibilityRole="button"
        accessibilityLabel={[name, detail, trailing].filter(Boolean).join(", ")}
        onPress={onPress}
        style={styles.row}
      >
        {icon === undefined ? null : (
          <ShellIcon name={icon} size={20} color={theme.color(iconColor)} />
        )}
        <View style={styles.copy}>
          <Text numberOfLines={1} style={[styles.title, { color: theme.color("foreground") }]}>
            {name}
          </Text>
          {detail ? (
            <Text numberOfLines={1} style={[styles.detail, { color: muted }]}>
              {detail}
            </Text>
          ) : null}
        </View>
        {trailing ? <Text style={[styles.trailing, { color: muted }]}>{trailing}</Text> : null}
        {opensList ? <ShellIcon name="forward" size={16} color={muted} /> : null}
      </PressableDim>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 12, overflow: "hidden" },
  first: { borderTopLeftRadius: 18, borderTopRightRadius: 18 },
  last: { borderBottomLeftRadius: 18, borderBottomRightRadius: 18 },
  row: {
    minHeight: MINIMUM_TOUCH_TARGET + 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 16, lineHeight: 21 },
  detail: { fontSize: 14, lineHeight: 19 },
  trailing: { fontSize: 13 },
});
