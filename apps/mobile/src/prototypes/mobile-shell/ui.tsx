import { useEffect, useState, type ComponentRef, type ReactNode, type Ref } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  type CSSStyle,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import type { TokenName } from "@skriuw/theme";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { MOOD_LEVELS, type MoodLevel } from "@skriuw/renderer-core/journal/moods";
import { MOOD_OPTIONS } from "../../features/journal/model";
import type { ShellIconName } from "../../shell/destinations";
import { snapHaptic } from "../../shell/haptics";
import { ShellIcon } from "../../shell/icons";
import { PRESS_EASING, STATE_MS } from "../../shell/motion";
import { PressableDim } from "../../shell/pressable-dim";
import { PressableScale } from "../../shell/pressable-scale";
import { useTheme } from "../../shell/theme";
import { TODAY, dayLabel, taskTitle, type Task } from "./data";
import { formatCount, singleLine } from "../../shell/format";
import { useStore } from "./store";

export type InputHandle = ComponentRef<typeof TextInput>;

type LabelProps = {
  children: ReactNode;
  size?: number;
  weight?: TextStyle["fontWeight"];
  color?: TokenName;
  lines?: number;
  heading?: boolean;
  style?: TextStyle;
};

export function Label({
  children,
  size = 16,
  weight = "400",
  color = "foreground",
  lines,
  heading,
  style,
}: LabelProps) {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole={heading ? "header" : undefined}
      numberOfLines={lines}
      style={[
        {
          fontSize: size,
          fontWeight: weight,
          lineHeight: Math.round(size * (size > 20 ? 1.2 : 1.4)),
          letterSpacing: size > 24 ? -0.5 : 0,
          color: theme.color(color),
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

type IconButtonProps = {
  icon: ShellIconName;
  label: string;
  onPress: () => void;
  color?: TokenName;
  fill?: TokenName;
  size?: number;
  selected?: boolean;
};

export function IconButton({
  icon,
  label,
  onPress,
  color = "muted-foreground",
  fill,
  size = 44,
  selected,
}: IconButtonProps) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={[
        FILL_TRANSITION,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: fill ? theme.color(fill) : "transparent",
        },
      ]}
    >
      <ShellIcon name={icon} size={22} color={theme.color(selected ? "foreground" : color)} />
    </PressableScale>
  );
}

type RowProps = {
  title: string;
  detail?: string;
  trailing?: string;
  icon?: ShellIconName;
  iconColor?: TokenName;
  onPress: () => void;
  chevron?: "right" | "down" | "up";
  indent?: number;
  selected?: boolean;
  label?: string;
  tall?: boolean;
  wrap?: boolean;
};

export function Row({
  title,
  detail,
  trailing,
  icon,
  iconColor = "muted-foreground",
  onPress,
  chevron,
  indent = 0,
  selected,
  label,
  tall,
  wrap,
}: RowProps) {
  const theme = useTheme();
  return (
    <PressableDim
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={onPress}
      style={{
        minHeight: tall ? 64 : 48,
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 8,
        paddingLeft: 16 + indent * 20,
        paddingRight: 16,
        backgroundColor: selected ? theme.color("accent") : "transparent",
      }}
    >
      {icon ? <ShellIcon name={icon} size={20} color={theme.color(iconColor)} /> : null}
      <View style={styles.grow}>
        <Label lines={wrap ? 2 : 1} weight={detail ? "500" : "400"}>
          {singleLine(title).trim()}
        </Label>
        {detail ? (
          <Label size={14} color="muted-foreground" lines={1}>
            {detail}
          </Label>
        ) : null}
      </View>
      {trailing ? (
        <Label size={13} color="muted-foreground">
          {trailing}
        </Label>
      ) : null}
      {chevron ? (
        <Animated.View
          style={[
            CHEVRON_TRANSITION,
            {
              transform: [
                { rotate: chevron === "right" ? "0deg" : chevron === "down" ? "90deg" : "-90deg" },
              ],
            },
          ]}
        >
          <ShellIcon name="forward" size={16} color={theme.color("theme-text-dim")} />
        </Animated.View>
      ) : null}
    </PressableDim>
  );
}

export function SectionTitle({ children, count }: { children: string; count?: number }) {
  return (
    <View style={styles.section}>
      <Label
        size={14}
        weight="600"
        color="muted-foreground"
        heading
        lines={1}
        style={styles.shrink}
      >
        {children}
      </Label>
      {count === undefined ? null : (
        <Label size={14} color="theme-text-dim">
          {formatCount(count)}
        </Label>
      )}
    </View>
  );
}

type ChipProps = {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: ShellIconName;
  a11yLabel?: string;
};

export function Chip({ label, selected, onPress, icon, a11yLabel }: ChipProps) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={a11yLabel ?? label}
      accessibilityState={{ selected }}
      onPress={onPress}
      hitSlop={{ top: 4, bottom: 4 }}
      style={[styles.chip, { backgroundColor: theme.color(selected ? "accent-ink" : "secondary") }]}
    >
      {icon ? (
        <ShellIcon
          name={icon}
          size={16}
          color={theme.color(selected ? "accent-ink-foreground" : "muted-foreground")}
        />
      ) : null}
      <Label size={14} weight="500" color={selected ? "accent-ink-foreground" : "foreground"}>
        {label}
      </Label>
    </PressableScale>
  );
}

type FieldProps = TextInputProps & { ref?: Ref<InputHandle>; leading?: ShellIconName };

export function Field({ leading, style, ref, ...rest }: FieldProps) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, { backgroundColor: theme.color(focused ? "muted" : "secondary") }]}>
      {leading ? (
        <ShellIcon
          name={leading}
          size={18}
          color={theme.color(focused ? "foreground" : "muted-foreground")}
        />
      ) : null}
      <TextInput
        {...rest}
        ref={ref}
        placeholderTextColor={theme.color("muted-foreground")}
        onFocus={(event) => {
          setFocused(true);
          rest.onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          rest.onBlur?.(event);
        }}
        style={[styles.fieldInput, { color: theme.color("foreground") }, style]}
      />
    </View>
  );
}

type GrowingInputProps = TextInputProps & { value: string; textStyle: TextStyle };

export function GrowingInput({
  value,
  textStyle,
  ref,
  ...rest
}: GrowingInputProps & { ref?: Ref<InputHandle> }) {
  const theme = useTheme();
  return (
    <View>
      <Text
        aria-hidden
        accessibilityElementsHidden
        importantForAccessibility="no"
        style={[styles.ghost, textStyle]}
      >
        {value.length === 0 || value.endsWith("\n") ? `${value} ` : value}
      </Text>
      <TextInput
        {...rest}
        ref={ref}
        multiline
        scrollEnabled={false}
        value={value}
        placeholderTextColor={theme.color("theme-text-dim")}
        style={[styles.growing, textStyle, { color: theme.color("foreground") }]}
      />
    </View>
  );
}

const CHECK_TRANSITION: CSSStyle<ViewStyle> = {
  transitionProperty: ["backgroundColor", "borderColor", "transform"],
  transitionDuration: STATE_MS,
  transitionTimingFunction: PRESS_EASING,
};

const TICK_TRANSITION: CSSStyle<ViewStyle> = {
  transitionProperty: ["opacity", "transform"],
  transitionDuration: STATE_MS,
  transitionTimingFunction: PRESS_EASING,
};
const TICK_SHOWN: ViewStyle = { opacity: 1, transform: [{ scale: 1 }] };
const TICK_HIDDEN: ViewStyle = { opacity: 0, transform: [{ scale: 0.9 }] };

export const FILL_TRANSITION: CSSStyle<ViewStyle> = {
  transitionProperty: ["transform", "backgroundColor"],
  transitionDuration: STATE_MS,
  transitionTimingFunction: PRESS_EASING,
};

const CHEVRON_TRANSITION: CSSStyle<ViewStyle> = {
  transitionProperty: "transform",
  transitionDuration: STATE_MS,
  transitionTimingFunction: PRESS_EASING,
};

type CheckProps = { checked: boolean; label: string; onPress: () => void; urgent?: boolean };

export function Check({ checked, label, onPress, urgent }: CheckProps) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked }}
      onPress={() => {
        snapHaptic();
        onPress();
      }}
      style={styles.checkTarget}
    >
      <Animated.View
        style={[
          styles.check,
          CHECK_TRANSITION,
          {
            borderColor: theme.color(
              checked ? "accent-ink" : urgent ? "destructive" : "theme-text-dim",
            ),
            backgroundColor: checked ? theme.color("accent-ink") : theme.color("accent-ink", 0),
          },
        ]}
      >
        <Animated.View style={[TICK_TRANSITION, checked ? TICK_SHOWN : TICK_HIDDEN]}>
          <Svg width={14} height={14} viewBox="0 0 14 14">
            <Path
              d="M3 7.4 5.8 10 11 4.4"
              fill="none"
              stroke={theme.color("accent-ink-foreground")}
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </Animated.View>
      </Animated.View>
    </PressableScale>
  );
}

type DueProps = { due: DateKey | null; onChange: (due: DateKey | null) => void };

export function DueChips({ due, onChange }: DueProps) {
  const options: [string, DateKey | null][] = [
    ["Today", TODAY],
    ["Tomorrow", shiftDay(TODAY, 1)],
    ["Next week", shiftDay(TODAY, 7)],
    ["No date", null],
  ];
  return (
    <View style={styles.wrap}>
      {options.map(([label, value]) => (
        <Chip key={label} label={label} selected={due === value} onPress={() => onChange(value)} />
      ))}
    </View>
  );
}

type TaskRowProps = { task: Task; onOpenNote?: (id: string) => void; showDue?: boolean };

export function TaskRow({ task, onOpenNote, showDue = true }: TaskRowProps) {
  const store = useStore();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const note = store.workspace.notes.find((item) => item.id === task.noteId && !item.trashed);
  const overdue = !task.done && task.due !== null && task.due < TODAY;
  const due = task.due !== null && (showDue || overdue) ? dayLabel(task.due) : null;
  const detail = [due, note?.title].filter(Boolean).join(", ");
  return (
    <View style={{ backgroundColor: open ? theme.color("secondary", 0.6) : "transparent" }}>
      <View style={styles.taskRow}>
        <Check
          checked={task.done}
          urgent={task.urgent}
          label={`${task.done ? "Reopen" : "Complete"} ${taskTitle(task)}`}
          onPress={() => store.patchTask(task.id, { done: !task.done })}
        />
        <PressableDim
          accessibilityRole="button"
          accessibilityLabel={`Edit ${taskTitle(task)}`}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen(!open)}
          style={styles.taskBody}
        >
          <Label
            lines={open ? undefined : 2}
            color={task.done ? "muted-foreground" : "foreground"}
            style={task.done ? { textDecorationLine: "line-through" } : undefined}
          >
            {taskTitle(task)}
          </Label>
          {detail.length > 0 ? (
            <Label size={13} color={overdue ? "destructive" : "muted-foreground"} lines={1}>
              {detail}
            </Label>
          ) : null}
        </PressableDim>
      </View>
      {open ? (
        <Animated.View entering={FadeIn.duration(STATE_MS)} style={styles.taskEdit}>
          <Field
            accessibilityLabel="Task title"
            value={task.title}
            onChangeText={(title) => store.patchTask(task.id, { title })}
          />
          <DueChips due={task.due} onChange={(next) => store.patchTask(task.id, { due: next })} />
          <View style={styles.wrap}>
            {note && onOpenNote ? (
              <Chip
                label="Open note"
                icon="notes"
                selected={false}
                onPress={() => onOpenNote(note.id)}
              />
            ) : null}
            <Chip
              label="Delete task"
              icon="trash"
              selected={false}
              onPress={() => store.removeTask(task)}
            />
          </View>
        </Animated.View>
      ) : null}
    </View>
  );
}

type MoodProps = { mood: MoodLevel | null; onChange: (mood: MoodLevel | null) => void };

export function MoodScale({ mood, onChange }: MoodProps) {
  const theme = useTheme();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel="Mood" style={styles.moods}>
      {MOOD_LEVELS.map((level) => {
        const selected = level === mood;
        return (
          <PressableScale
            key={level}
            accessibilityRole="radio"
            accessibilityLabel={MOOD_OPTIONS[level].label}
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(selected ? null : level)}
            style={[
              styles.mood,
              FILL_TRANSITION,
              {
                backgroundColor: selected
                  ? theme.color(MOOD_OPTIONS[level].token, 0.22)
                  : theme.color("secondary"),
              },
            ]}
          >
            <Label
              size={13}
              weight="500"
              color={selected ? MOOD_OPTIONS[level].token : "muted-foreground"}
            >
              {MOOD_OPTIONS[level].label}
            </Label>
          </PressableScale>
        );
      })}
    </View>
  );
}

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

const UNDO_MS = 5000;

export function UndoBar({ bottom }: { bottom: number }) {
  const store = useStore();
  const theme = useTheme();
  const undo = store.undo;
  const dismiss = store.dismissUndo;
  useEffect(() => {
    if (undo === null) return;
    const timer = setTimeout(dismiss, UNDO_MS);
    return () => clearTimeout(timer);
  }, [dismiss, undo]);
  if (undo === null) return null;
  return (
    <Animated.View
      entering={FadeInDown.duration(220).easing(EASE_OUT)}
      exiting={FadeOut.duration(150).easing(EASE_OUT)}
      accessibilityLiveRegion="polite"
      style={[styles.undo, { bottom, backgroundColor: theme.color("muted") }]}
    >
      <Label size={15} style={styles.grow}>
        {undo.message}
      </Label>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Undo"
        onPress={undo.run}
        style={styles.undoButton}
      >
        <Label size={15} weight="600">
          Undo
        </Label>
      </PressableScale>
    </Animated.View>
  );
}

const LIST_STEP = 50;

type CappedProps<Item> = {
  items: readonly Item[];
  render: (item: Item) => ReactNode;
};

export function Capped<Item>({ items, render }: CappedProps<Item>) {
  const [shown, setShown] = useState(LIST_STEP);
  const rest = items.length - shown;
  return (
    <>
      {items.slice(0, shown).map(render)}
      {rest > 0 ? (
        <Row
          title={`Show ${formatCount(Math.min(LIST_STEP, rest))} more`}
          onPress={() => setShown(shown + LIST_STEP)}
        />
      ) : null}
    </>
  );
}

export const styles = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  grow: { flex: 1, minWidth: 0 },
  shrink: { flexShrink: 1, minWidth: 0 },
  section: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 24,
    paddingBottom: 6,
  },
  chip: {
    minHeight: 36,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 18,
  },
  field: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    borderRadius: 24,
    flexShrink: 1,
  },
  fieldInput: { flex: 1, minWidth: 0, minHeight: 44, fontSize: 16, padding: 0 },
  ghost: { opacity: 0, minHeight: 24 },
  growing: {
    position: "absolute",
    inset: 0,
    padding: 0,
    margin: 0,
    borderWidth: 0,
    overflow: "hidden",
    textAlignVertical: "top",
  },
  checkTarget: {
    flexShrink: 0,
    width: 44,
    minHeight: 52,
    alignItems: "center",
    justifyContent: "center",
  },
  check: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  taskRow: { flexDirection: "row", alignItems: "flex-start", paddingHorizontal: 5, minHeight: 52 },
  taskBody: { flex: 1, minWidth: 0, minHeight: 52, justifyContent: "center", paddingVertical: 6 },
  taskEdit: { gap: 12, paddingHorizontal: 16, paddingBottom: 16 },
  moods: { flexDirection: "row", gap: 6 },
  mood: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  undo: {
    position: "absolute",
    left: 12,
    right: 12,
    minHeight: 52,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 16,
    paddingRight: 4,
    zIndex: 50,
  },
  undoButton: { minHeight: 44, paddingHorizontal: 14, justifyContent: "center" },
});
