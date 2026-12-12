import { router, type Href } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { scheduleOnRN } from "react-native-worklets";
import type { ShellIconName } from "./destinations";
import { ShellIcon } from "./icons";
import {
  MINIMUM_TOUCH_TARGET,
  TAB_BAR_HEIGHT,
  TAB_ICON_SIZE,
  TAB_LABEL_SIZE,
  TAB_RESTING_ALPHA,
} from "./metrics";
import { clamp } from "./motion";
import { HOME_PATH, SEARCH_PATH, type ShellTab } from "./navigation";
import { PressableScale } from "./pressable-scale";
import { useTheme } from "./theme";

type Props = {
  tab: ShellTab;
  keyboard: SharedValue<number>;
  height: SharedValue<number>;
  onCreateNote: () => void;
};

type TabItem = { tab: ShellTab; label: string; icon: ShellIconName; path: string };

const LEADING_TABS: readonly TabItem[] = [
  { tab: "home", label: "Home", icon: "notes", path: HOME_PATH },
  { tab: "journal", label: "Journal", icon: "journal", path: "/journal" },
];

const TRAILING_TABS: readonly TabItem[] = [
  { tab: "tasks", label: "Tasks", icon: "tasks", path: "/tasks" },
  { tab: "search", label: "Search", icon: "search", path: SEARCH_PATH },
];

/**
 * The four tabs with New note between them, sized for thumbs and padded for
 * the home indicator. Tags, people and the trash are reached from Home
 * (ADR-0074). A tab replaces the current entry rather than pushing one, so
 * back leaves the application instead of walking through every tab visited
 * (ADR-0047).
 *
 * It floats over the bottom of the content column, which keeps clear of it,
 * and steps aside for the software keyboard as `:root[data-keyboard="open"]`
 * does in the compact shell: it slides down by its own height, frame by frame
 * with the keyboard's real position (`keyboard`, from 0 closed to 1 open), and
 * never leaves the layout, so nothing behind it jumps. Reduced motion fades it.
 */
export function TabBar({ tab, keyboard, height, onCreateNote }: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [stowed, setStowed] = useState(false);

  useAnimatedReaction(
    () => keyboard.get() > 0,
    (now, before) => {
      if (now !== before) {
        scheduleOnRN(setStowed, now);
      }
    },
  );

  const motionStyle = useAnimatedStyle(() => {
    const progress = clamp(keyboard.get(), 0, 1);
    return reducedMotion
      ? { opacity: 1 - progress }
      : { transform: [{ translateY: progress * height.get() }] };
  });

  return (
    <Animated.View
      accessibilityRole="tabbar"
      accessibilityLabel="Primary"
      accessibilityElementsHidden={stowed}
      importantForAccessibility={stowed ? "no-hide-descendants" : "auto"}
      pointerEvents={stowed ? "none" : "auto"}
      onLayout={(event) => height.set(event.nativeEvent.layout.height)}
      style={[
        styles.bar,
        {
          paddingBottom: insets.bottom,
          backgroundColor: theme.color("sidebar-background"),
          borderTopColor: theme.color("sidebar-border"),
        },
        motionStyle,
      ]}
    >
      {LEADING_TABS.map((item) => (
        <TabButton key={item.tab} item={item} active={item.tab === tab} />
      ))}
      <View style={styles.tab}>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="New note"
          onPress={onCreateNote}
          style={[styles.create, { backgroundColor: theme.color("accent-ink") }]}
        >
          <ShellIcon name="plus" size={22} color={theme.color("accent-ink-foreground")} />
        </PressableScale>
      </View>
      {TRAILING_TABS.map((item) => (
        <TabButton key={item.tab} item={item} active={item.tab === tab} />
      ))}
    </Animated.View>
  );
}

type TabButtonProps = {
  item: TabItem;
  active: boolean;
};

function TabButton({ item, active }: TabButtonProps) {
  const theme = useTheme();
  const [presses, setPresses] = useState(0);
  const color = theme.color("sidebar-foreground", active ? 1 : TAB_RESTING_ALPHA);
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityLabel={item.label}
      accessibilityState={{ selected: active }}
      onPressIn={() => setPresses((current) => current + 1)}
      onPress={() => router.replace(item.path as Href)}
      style={styles.tab}
    >
      <ShellIcon name={item.icon} size={TAB_ICON_SIZE} color={color} playKey={presses} />
      <Text numberOfLines={1} style={[styles.label, { color }]}>
        {item.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "stretch",
    borderTopWidth: StyleSheet.hairlineWidth,
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: TAB_BAR_HEIGHT,
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  create: {
    width: MINIMUM_TOUCH_TARGET,
    height: MINIMUM_TOUCH_TARGET,
    borderRadius: MINIMUM_TOUCH_TARGET / 2,
    alignItems: "center",
    justifyContent: "center",
  },
  label: {
    fontSize: TAB_LABEL_SIZE,
    lineHeight: TAB_LABEL_SIZE + 2,
    fontWeight: "500",
    maxWidth: "100%",
  },
});
