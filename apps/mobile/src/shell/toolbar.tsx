import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import type { ShellIconName } from "./destinations";
import { ShellIcon } from "./icons";
import { MINIMUM_TOUCH_TARGET, TOOLBAR_HEIGHT } from "./metrics";
import { useTheme } from "./theme";
import { PressableScale } from "./pressable-scale";

type NoteControls = {
  pinned: boolean;
  onTogglePin: () => void;
  onDelete: () => void;
};

type Props = {
  title: string | null;
  onBack: (() => void) | null;
  note: NoteControls | null;
  onOpenTree: () => void;
  onOpenAccount: () => void;
};

/**
 * The 44 pt chrome above the content column: the tree or the way back on the
 * left, the open note's actions or the account on the right. Search and New
 * note live in the tab bar, within reach of a thumb (ADR-0074).
 */
export function Toolbar({ title, onBack, note, onOpenTree, onOpenAccount }: Props) {
  const theme = useTheme();
  return (
    <View
      style={[
        styles.bar,
        {
          backgroundColor: theme.color("sidebar-background"),
          borderBottomColor: theme.color("sidebar-border"),
        },
      ]}
    >
      {onBack === null ? (
        <Control key="menu" icon="menu" label="Open notes tree" onPress={onOpenTree} />
      ) : (
        <Control key="back" icon="back" label="Back" onPress={onBack} />
      )}
      {title === null ? (
        <View style={styles.spacer} />
      ) : (
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[styles.title, { color: theme.color("sidebar-foreground") }]}
        >
          {title}
        </Text>
      )}
      {note === null ? (
        <Control icon="account" label="Account and settings" onPress={onOpenAccount} />
      ) : (
        <>
          <Control
            icon="pin"
            label={note.pinned ? "Unpin note" : "Pin note"}
            selected={note.pinned}
            onPress={note.onTogglePin}
          />
          <Control icon="trash" label="Delete note" onPress={note.onDelete} />
        </>
      )}
    </View>
  );
}

type ControlProps = {
  icon: ShellIconName;
  label: string;
  selected?: boolean;
  onPress: () => void;
};

function Control({ icon, label, selected, onPress }: ControlProps) {
  const theme = useTheme();
  const [presses, setPresses] = useState(0);
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPressIn={() => setPresses((current) => current + 1)}
      onPress={onPress}
      style={styles.control}
    >
      <ShellIcon
        name={icon}
        color={selected ? theme.color("favorite") : theme.color("sidebar-foreground", 0.75)}
        playKey={presses}
      />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  bar: {
    height: TOOLBAR_HEIGHT,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  control: {
    width: MINIMUM_TOUCH_TARGET,
    height: TOOLBAR_HEIGHT,
    alignItems: "center",
    justifyContent: "center",
  },
  spacer: {
    flex: 1,
  },
  title: {
    flex: 1,
    minWidth: 0,
    textAlign: "center",
    fontSize: 15,
    fontWeight: "600",
  },
});
