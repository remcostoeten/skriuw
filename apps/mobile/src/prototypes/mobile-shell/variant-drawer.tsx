import { useState } from "react";
import { Keyboard, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type CSSStyle,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { shiftDay, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { MOOD_OPTIONS } from "../../features/journal/model";
import type { ShellIconName } from "../../shell/destinations";
import { AXIS_LOCK_PX } from "../../shell/edge-swipe";
import { snapHaptic, tickHaptic } from "../../shell/haptics";
import {
  PRESS_EASING,
  SETTLE_SPRING,
  SNAP_BACK_SPRING,
  STATE_MS,
  projectVelocity,
} from "../../shell/motion";
import { ShellIcon } from "../../shell/icons";
import { PressableScale } from "../../shell/pressable-scale";
import { useTheme } from "../../shell/theme";
import { TODAY, dayLabel, liveNotes, noteTitle, taskGroups, type Workspace } from "./data";
import {
  AccountPanel,
  EntryEditor,
  Message,
  NoteEditor,
  ReferenceList,
  SearchResults,
  TrashList,
} from "./documents";
import { useStage } from "./stage";
import { useStore } from "./store";
import {
  Capped,
  Field,
  IconButton,
  Label,
  Row,
  SectionTitle,
  TaskRow,
  UndoBar,
  styles,
} from "./ui";

type Doc = { kind: "note"; id: string } | { kind: "day"; day: DateKey };
type Panel = "notes" | "tasks" | "journal" | "tags" | "people" | "trash" | "account";
type Detent = "closed" | "half" | "full";

const PANELS: [Panel, string, ShellIconName][] = [
  ["notes", "Notes", "notes"],
  ["tasks", "Tasks", "tasks"],
  ["journal", "Journal", "journal"],
  ["tags", "Tags", "tags"],
  ["people", "People", "people"],
  ["trash", "Trash", "trash"],
  ["account", "Account", "account"],
];

const SHEET_SPRING = { duration: 300, dampingRatio: 0.8 } as const;
const DOC_ENTER: CSSStyle<ViewStyle> = {
  animationName: { from: { opacity: 0 }, to: { opacity: 1 } },
  animationDuration: STATE_MS,
  animationTimingFunction: PRESS_EASING,
};
const BAR = 88;
const TOP_GAP = 12;

function docKey(doc: Doc): string {
  return doc.kind === "note" ? doc.id : doc.day;
}

function docTitle(doc: Doc, workspace: Workspace): string {
  if (doc.kind === "day") return dayLabel(doc.day);
  const note = workspace.notes.find((item) => item.id === doc.id);
  return note ? noteTitle(note) : "Untitled";
}

function docLives(doc: Doc, workspace: Workspace): boolean {
  return doc.kind === "day" || workspace.notes.some((note) => note.id === doc.id && !note.trashed);
}

export function DrawerVariant() {
  const store = useStore();
  const stage = useStage();
  const theme = useTheme();
  const reduced = useReducedMotion();
  const { workspace } = store;
  const [opened, setOpened] = useState<Doc[]>(() => [
    ...liveNotes(workspace)
      .slice(0, 3)
      .map((note): Doc => ({ kind: "note", id: note.id })),
    { kind: "day", day: TODAY },
  ]);
  const [currentKey, setCurrentKey] = useState(() => liveNotes(workspace)[0]?.id ?? TODAY);
  const [freshId, setFreshId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>("notes");
  const [detent, setDetent] = useState<Detent>("closed");
  const [query, setQuery] = useState("");

  const docs = opened.filter((doc) => docLives(doc, workspace));
  const index = Math.max(
    0,
    docs.findIndex((doc) => docKey(doc) === currentKey),
  );
  const doc = docs[index];
  const note =
    doc?.kind === "note" ? workspace.notes.find((item) => item.id === doc.id) : undefined;

  const sheetHeight = stage.height - TOP_GAP;
  const closedY = sheetHeight - BAR - stage.bottom;
  const halfY = Math.round(sheetHeight * 0.5);
  const y = useSharedValue(closedY);
  const startY = useSharedValue(0);
  const x = useSharedValue(0);

  function offsetOf(target: Detent): number {
    return target === "full" ? 0 : target === "half" ? halfY : closedY;
  }

  function moveTo(target: Detent) {
    setDetent(target);
    if (target === "closed") {
      setQuery("");
      Keyboard.dismiss();
    }
    const to = offsetOf(target);
    y.set(reduced ? withTiming(to, { duration: 0 }) : withSpring(to, SETTLE_SPRING));
  }

  function settled(target: Detent) {
    if (target !== detent) snapHaptic();
    setDetent(target);
    if (target === "closed") {
      setQuery("");
      Keyboard.dismiss();
    }
  }

  function show(next: Doc) {
    setOpened((now) => [next, ...now.filter((item) => docKey(item) !== docKey(next)).slice(0, 5)]);
    setCurrentKey(docKey(next));
    moveTo("closed");
  }

  function showNote(id: string) {
    show({ kind: "note", id });
  }

  function newNote() {
    const id = store.createNote(note?.folderId ?? null);
    setFreshId(id);
    showNote(id);
  }

  function step(amount: number) {
    const next = docs[index + amount];
    if (next === undefined) return;
    tickHaptic();
    setCurrentKey(docKey(next));
  }

  function choosePanel(next: Panel) {
    setPanel(next);
    setQuery("");
    if (detent === "closed") moveTo("half");
  }

  const sheetPan = usePanGesture({
    activeOffsetY: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    failOffsetX: [-AXIS_LOCK_PX * 2, AXIS_LOCK_PX * 2],
    onActivate: () => {
      startY.set(y.get());
    },
    onUpdate: (event) => {
      const next = startY.get() + event.translationY;
      y.set(next < 0 ? next * 0.25 : next > closedY ? closedY + (next - closedY) * 0.25 : next);
    },
    onDeactivate: (event) => {
      const resting = y.get() + projectVelocity(event.velocityY);
      const target: Detent =
        resting < halfY / 2 ? "full" : resting < (halfY + closedY) / 2 ? "half" : "closed";
      const to = target === "full" ? 0 : target === "half" ? halfY : closedY;
      y.set(withSpring(to, { ...SHEET_SPRING, velocity: event.velocityY }));
      scheduleOnRN(settled, target);
    },
  });

  const canBack = index > 0;
  const canForward = index < docs.length - 1;

  const titlePan = usePanGesture({
    activeOffsetX: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    failOffsetY: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    onUpdate: (event) => {
      const blocked = event.translationX > 0 ? !canBack : !canForward;
      x.set(event.translationX * (blocked ? 0.2 : 0.8));
    },
    onDeactivate: (event) => {
      const travelled = event.translationX + projectVelocity(event.velocityX);
      const amount = travelled < 0 ? 1 : -1;
      const allowed = amount < 0 ? canBack : canForward;
      if (!event.canceled && allowed && Math.abs(travelled) > 70) {
        scheduleOnRN(step, amount);
      }
      x.set(withSpring(0, { ...SNAP_BACK_SPRING, dampingRatio: 1, velocity: event.velocityX }));
    },
  });

  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const barStyle = useAnimatedStyle(() => ({
    opacity: interpolate(y.get(), [halfY + 80, closedY], [0, 1], "clamp"),
  }));
  const headStyle = useAnimatedStyle(() => ({
    opacity: interpolate(y.get(), [halfY + 20, closedY - 60], [1, 0], "clamp"),
  }));
  const docStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  const visible = detent === "half" ? halfY : closedY;

  return (
    <View style={[styles.fill, { backgroundColor: theme.color("background") }]}>
      <Animated.View style={[styles.fill, docStyle]}>
        <Animated.View key={currentKey} style={[styles.fill, DOC_ENTER]}>
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingTop: 28,
              paddingBottom: sheetHeight - visible + 24,
            }}
          >
            {note ? (
              <NoteEditor note={note} autoFocus={note.id === freshId} />
            ) : doc?.kind === "day" ? (
              <EntryEditor day={doc.day} onOpenNote={showNote} />
            ) : (
              <Message>No note open. Tap the plus to start one.</Message>
            )}
          </ScrollView>
        </Animated.View>
      </Animated.View>

      <Animated.View
        style={[
          local.sheet,
          {
            top: TOP_GAP,
            height: sheetHeight + 80,
            backgroundColor: theme.color("card"),
            borderColor: theme.color("border"),
          },
          sheetStyle,
        ]}
      >
        <GestureDetector gesture={sheetPan}>
          <View>
            <PressableScale
              accessibilityRole="button"
              accessibilityLabel={
                detent === "closed"
                  ? "Open drawer"
                  : detent === "half"
                    ? "Expand drawer"
                    : "Close drawer"
              }
              onPress={() =>
                moveTo(detent === "closed" ? "half" : detent === "half" ? "full" : "closed")
              }
              hitSlop={{ top: 8, bottom: 4, left: 60, right: 60 }}
              style={local.grabTarget}
            >
              <View style={[local.grabber, { backgroundColor: theme.color("theme-text-dim") }]} />
            </PressableScale>
            <View style={local.heads}>
              <Animated.View
                accessibilityElementsHidden={detent !== "closed"}
                importantForAccessibility={detent === "closed" ? "auto" : "no-hide-descendants"}
                style={[
                  local.bar,
                  barStyle,
                  { pointerEvents: detent === "closed" ? "auto" : "none" },
                ]}
              >
                <IconButton
                  icon="search"
                  label="Search"
                  color="foreground"
                  onPress={() => choosePanel("notes")}
                />
                <GestureDetector gesture={titlePan}>
                  <View style={styles.grow}>
                    <PressableScale
                      accessibilityRole="button"
                      accessibilityLabel="Current document, swipe to switch"
                      accessibilityActions={[
                        { name: "increment", label: "Next document" },
                        { name: "decrement", label: "Previous document" },
                      ]}
                      onAccessibilityAction={(event) =>
                        step(event.nativeEvent.actionName === "increment" ? 1 : -1)
                      }
                      onPress={() => moveTo("half")}
                      style={local.current}
                    >
                      <Label size={15} weight="600" lines={1}>
                        {doc ? docTitle(doc, workspace) : "No note open"}
                      </Label>
                      <View style={local.dots}>
                        {docs.map((item) => (
                          <View
                            key={docKey(item)}
                            style={[
                              local.dot,
                              {
                                backgroundColor: theme.color(
                                  docKey(item) === currentKey ? "foreground" : "theme-text-dim",
                                ),
                              },
                            ]}
                          />
                        ))}
                      </View>
                    </PressableScale>
                  </View>
                </GestureDetector>
                <IconButton
                  icon="plus"
                  label="New note"
                  color="accent-ink-foreground"
                  fill="accent-ink"
                  onPress={newNote}
                />
              </Animated.View>
              <Animated.View
                accessibilityElementsHidden={detent === "closed"}
                importantForAccessibility={detent === "closed" ? "no-hide-descendants" : "auto"}
                style={[
                  local.searchRow,
                  headStyle,
                  { pointerEvents: detent === "closed" ? "none" : "auto" },
                ]}
              >
                <View style={styles.grow}>
                  <Field
                    leading="search"
                    accessibilityLabel="Search notes, tasks and journal"
                    placeholder="Search"
                    value={query}
                    onFocus={() => moveTo("full")}
                    onChangeText={setQuery}
                    onKeyPress={(event) => {
                      if (event.nativeEvent.key === "Escape") moveTo("closed");
                    }}
                  />
                </View>
                {note && query.length === 0 ? (
                  <>
                    <IconButton
                      icon="pin"
                      label={note.pinned ? "Unpin open note" : "Pin open note"}
                      selected={note.pinned}
                      color="theme-text-dim"
                      onPress={() => store.patchNote(note.id, { pinned: !note.pinned })}
                    />
                    <IconButton
                      icon="trash"
                      label="Delete open note"
                      onPress={() => {
                        store.trashNote(note);
                        const next = docs[index + 1] ?? docs[index - 1];
                        if (next) setCurrentKey(docKey(next));
                        moveTo("closed");
                      }}
                    />
                  </>
                ) : null}
              </Animated.View>
            </View>
          </View>
        </GestureDetector>

        <Animated.View
          accessibilityElementsHidden={detent === "closed"}
          importantForAccessibility={detent === "closed" ? "no-hide-descendants" : "auto"}
          style={[
            headStyle,
            {
              height: (detent === "half" ? sheetHeight - halfY : sheetHeight) - BAR - stage.bottom,
              pointerEvents: detent === "closed" ? "none" : "auto",
            },
          ]}
        >
          {query.length > 0 ? (
            <ScrollView keyboardShouldPersistTaps="handled">
              <SearchResults
                query={query}
                onOpenNote={showNote}
                onOpenDay={(day) => show({ kind: "day", day })}
              />
            </ScrollView>
          ) : (
            <>
              <View accessibilityRole="tablist" style={local.panels}>
                {PANELS.map(([kind, label, icon]) => {
                  const selected = kind === panel;
                  return (
                    <PressableScale
                      key={kind}
                      accessibilityRole="tab"
                      accessibilityLabel={label}
                      accessibilityState={{ selected }}
                      onPress={() => choosePanel(kind)}
                      style={[
                        local.panelTab,
                        selected
                          ? { flexGrow: 1, backgroundColor: theme.color("secondary") }
                          : null,
                      ]}
                    >
                      <ShellIcon
                        name={icon}
                        size={20}
                        color={theme.color(selected ? "foreground" : "muted-foreground")}
                      />
                      {selected && stage.width >= 360 ? (
                        <Label size={14} weight="600" lines={1}>
                          {label}
                        </Label>
                      ) : null}
                    </PressableScale>
                  );
                })}
              </View>
              <ScrollView
                key={panel}
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={local.page}
              >
                <PanelBody
                  panel={panel}
                  currentKey={currentKey}
                  onOpenNote={showNote}
                  onOpenDay={(day) => show({ kind: "day", day })}
                  onFocusField={() => moveTo("full")}
                />
              </ScrollView>
            </>
          )}
        </Animated.View>
      </Animated.View>
      <UndoBar bottom={BAR + stage.bottom + 12} />
    </View>
  );
}

type PanelProps = {
  panel: Panel;
  currentKey: string;
  onOpenNote: (id: string) => void;
  onOpenDay: (day: DateKey) => void;
  onFocusField: () => void;
};

function PanelBody({ panel, currentKey, onOpenNote, onOpenDay, onFocusField }: PanelProps) {
  const store = useStore();
  const { workspace } = store;
  const [title, setTitle] = useState("");
  const groups = taskGroups(workspace.tasks);
  switch (panel) {
    case "notes":
      if (liveNotes(workspace).length === 0 && workspace.folders.length === 0) {
        return <Message>No notes yet. Close the drawer and tap the plus.</Message>;
      }
      return <Tree parentId={null} depth={0} currentKey={currentKey} onOpenNote={onOpenNote} />;
    case "tasks":
      return (
        <>
          <View style={local.addTask}>
            <Field
              leading="plus"
              accessibilityLabel="Add a task for today"
              placeholder="Add a task for today"
              value={title}
              onFocus={onFocusField}
              onChangeText={setTitle}
              submitBehavior="submit"
              onSubmitEditing={() => {
                if (title.trim().length === 0) return;
                store.createTask(title.trim(), TODAY);
                setTitle("");
              }}
            />
          </View>
          {groups.length === 0 ? <Message>No tasks yet. Add one above.</Message> : null}
          {groups.map((group) => (
            <View key={group.label}>
              <SectionTitle count={group.tasks.length}>{group.label}</SectionTitle>
              <Capped
                items={group.tasks}
                render={(task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    showDue={group.label !== "Today"}
                    onOpenNote={onOpenNote}
                  />
                )}
              />
            </View>
          ))}
        </>
      );
    case "journal":
      return Array.from({ length: 14 }, (_, offset) => shiftDay(TODAY, -offset)).map((day) => {
        const entry = workspace.journal[day];
        return (
          <Row
            key={day}
            title={dayLabel(day)}
            trailing={entry?.mood ? MOOD_OPTIONS[entry.mood].label : undefined}
            selected={day === currentKey}
            onPress={() => onOpenDay(day)}
          />
        );
      });
    case "tags":
      return <ReferenceList kind="tag" onOpenNote={onOpenNote} />;
    case "people":
      return <ReferenceList kind="person" onOpenNote={onOpenNote} />;
    case "trash":
      return <TrashList />;
    case "account":
      return <AccountPanel />;
  }
}

type TreeProps = {
  parentId: string | null;
  depth: number;
  currentKey: string;
  onOpenNote: (id: string) => void;
};

function Tree({ parentId, depth, currentKey, onOpenNote }: TreeProps) {
  const { workspace } = useStore();
  const [expanded, setExpanded] = useState<readonly string[]>(["skriuw"]);
  return (
    <>
      {workspace.folders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const open = expanded.includes(folder.id);
          return (
            <View key={folder.id}>
              <Row
                icon="folder"
                title={folder.title}
                indent={depth}
                chevron={open ? "down" : "right"}
                onPress={() =>
                  setExpanded(
                    open ? expanded.filter((id) => id !== folder.id) : [...expanded, folder.id],
                  )
                }
              />
              {open ? (
                <Tree
                  parentId={folder.id}
                  depth={depth + 1}
                  currentKey={currentKey}
                  onOpenNote={onOpenNote}
                />
              ) : null}
            </View>
          );
        })}
      <Capped
        items={liveNotes(workspace).filter((note) => note.folderId === parentId)}
        render={(note) => (
          <Row
            key={note.id}
            icon={note.pinned ? "pin" : "notes"}
            title={noteTitle(note)}
            indent={depth}
            selected={note.id === currentKey}
            onPress={() => onOpenNote(note.id)}
          />
        )}
      />
    </>
  );
}

const local = StyleSheet.create({
  sheet: {
    position: "absolute",
    left: 0,
    right: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  grabTarget: { height: 20, alignItems: "center", justifyContent: "center" },
  grabber: { width: 40, height: 4, borderRadius: 2 },
  heads: { height: 56 },
  bar: {
    position: "absolute",
    inset: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 8,
  },
  searchRow: {
    position: "absolute",
    inset: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 2,
  },
  current: { minHeight: 48, alignItems: "center", justifyContent: "center", gap: 3 },
  dots: { flexDirection: "row", gap: 4 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  panels: { flexDirection: "row", paddingHorizontal: 8, paddingVertical: 6 },
  panelTab: {
    flexShrink: 1,
    minWidth: 0,
    height: 44,
    borderRadius: 22,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  addTask: { paddingHorizontal: 12, paddingTop: 8 },
  page: { paddingBottom: 40 },
});
