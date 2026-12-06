import { useEffect, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { shiftDay } from "@skriuw/renderer-core/journal/dates";
import { MOOD_OPTIONS } from "../../features/journal/model";
import { AXIS_LOCK_PX, EDGE_ZONE_PX } from "../../shell/edge-swipe";
import {
  SHEET_CURVE,
  SETTLE_SPRING,
  SNAP_BACK_SPRING,
  STATE_MS,
  projectVelocity,
} from "../../shell/motion";
import { snapHaptic } from "../../shell/haptics";
import { formatCount } from "../../shell/format";
import { PressableScale } from "../../shell/pressable-scale";
import { useTheme } from "../../shell/theme";
import {
  TODAY,
  countNotesInside,
  dayLabel,
  excerpt,
  liveNotes,
  noteTitle,
  plural,
  taskGroups,
  tasksForDay,
  type Note,
} from "./data";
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

type Screen =
  | { kind: "folder"; id: string }
  | { kind: "note"; id: string; fresh?: boolean }
  | { kind: "day"; day: DateKey }
  | { kind: "tasks" | "journal" | "tags" | "people" | "trash" | "account" };

type Layer = { key: number; screen: Screen; closing: boolean };
type Open = (screen: Screen) => void;

const PUSH_MS = 280;
const BAR_HEIGHT = 72;

export function IndexVariant() {
  const store = useStore();
  const stage = useStage();
  const theme = useTheme();
  const [layers, setLayers] = useState<Layer[]>([]);
  const [nextKey, setNextKey] = useState(1);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState("");
  const top = layers.filter((layer) => !layer.closing).at(-1);
  const screen = top?.screen;
  const hasField = screen === undefined || screen.kind === "folder" || screen.kind === "tasks";

  function open(next: Screen) {
    setLayers((now) => [...now, { key: nextKey, screen: next, closing: false }]);
    setNextKey(nextKey + 1);
    setSearching(false);
    setQuery("");
  }

  function back() {
    setLayers((now) =>
      now.map((layer) => (layer.key === top?.key ? { ...layer, closing: true } : layer)),
    );
  }

  function drop(key: number) {
    setLayers((now) => now.filter((layer) => layer.key !== key));
  }

  function newNote() {
    const folderId = screen?.kind === "folder" ? screen.id : null;
    open({ kind: "note", id: store.createNote(folderId), fresh: true });
  }

  return (
    <View style={[styles.fill, { backgroundColor: theme.color("background") }]}>
      <View style={styles.fill}>
        {searching ? (
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={local.page}>
            <SearchResults
              query={query}
              onOpenNote={(id) => open({ kind: "note", id })}
              onOpenDay={(day) => open({ kind: "day", day })}
            />
          </ScrollView>
        ) : (
          <>
            <Home open={open} />
            {layers.map((layer) => (
              <PushLayer
                key={layer.key}
                closing={layer.closing}
                onBack={back}
                onGone={() => drop(layer.key)}
                title={screenTitle(layer.screen, store.workspace.folders)}
                actions={
                  layer.screen.kind === "note" ? (
                    <NoteActions id={layer.screen.id} onDeleted={back} />
                  ) : null
                }
              >
                <ScreenBody screen={layer.screen} open={open} />
              </PushLayer>
            ))}
          </>
        )}
      </View>
      <UndoBar bottom={BAR_HEIGHT + stage.bottom + 8} />
      {hasField || searching ? (
        <KeyboardStickyView offset={{ opened: stage.bottom }}>
          <View
            style={[
              local.bar,
              { paddingBottom: 12 + stage.bottom, backgroundColor: theme.color("background") },
            ]}
          >
            {searching ? (
              <>
                <View style={styles.grow}>
                  <Field
                    autoFocus
                    leading="search"
                    accessibilityLabel="Search notes, tasks and journal"
                    placeholder="Search"
                    value={query}
                    onChangeText={setQuery}
                    onKeyPress={(event) => {
                      if (event.nativeEvent.key === "Escape") setSearching(false);
                    }}
                  />
                </View>
                <IconButton
                  icon="close"
                  label="Close search"
                  size={48}
                  onPress={() => {
                    setSearching(false);
                    setQuery("");
                  }}
                />
              </>
            ) : screen?.kind === "tasks" ? (
              <TaskField />
            ) : (
              <>
                <PressableScale
                  accessibilityRole="button"
                  accessibilityLabel="Search"
                  onPress={() => setSearching(true)}
                  style={[local.searchButton, { backgroundColor: theme.color("secondary") }]}
                >
                  <Label color="muted-foreground">Search</Label>
                </PressableScale>
                <IconButton
                  icon="plus"
                  label="New note"
                  size={48}
                  color="accent-ink-foreground"
                  fill="accent-ink"
                  onPress={newNote}
                />
              </>
            )}
          </View>
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}

function screenTitle(screen: Screen, folders: { id: string; title: string }[]): string {
  switch (screen.kind) {
    case "folder":
      return folders.find((folder) => folder.id === screen.id)?.title ?? "Folder";
    case "note":
    case "day":
      return "";
    default:
      return `${screen.kind.slice(0, 1).toUpperCase()}${screen.kind.slice(1)}`;
  }
}

function TaskField() {
  const store = useStore();
  const [title, setTitle] = useState("");
  return (
    <View style={styles.grow}>
      <Field
        leading="plus"
        accessibilityLabel="Add a task for today"
        placeholder="Add a task for today"
        value={title}
        onChangeText={setTitle}
        submitBehavior="submit"
        returnKeyType="done"
        onSubmitEditing={() => {
          if (title.trim().length === 0) return;
          store.createTask(title.trim(), TODAY);
          setTitle("");
        }}
      />
    </View>
  );
}

type PushLayerProps = {
  title: string;
  closing: boolean;
  actions: ReactNode;
  onBack: () => void;
  onGone: () => void;
  children: ReactNode;
};

function PushLayer({ title, closing, actions, onBack, onGone, children }: PushLayerProps) {
  const { width } = useStage();
  const theme = useTheme();
  const reduced = useReducedMotion();
  const x = useSharedValue(width);
  const released = useSharedValue(false);
  const start = useSharedValue(0);

  useEffect(() => {
    if (closing && released.get()) return;
    x.set(
      withTiming(
        closing ? width : 0,
        {
          duration: reduced ? STATE_MS : PUSH_MS,
          easing: SHEET_CURVE,
          reduceMotion: ReduceMotion.Never,
        },
        (finished) => {
          if (finished && closing) scheduleOnRN(onGone);
        },
      ),
    );
  }, [closing]);

  const pan = usePanGesture({
    hitSlop: { left: 0, width: EDGE_ZONE_PX },
    activeOffsetX: AXIS_LOCK_PX,
    failOffsetY: [-AXIS_LOCK_PX * 2, AXIS_LOCK_PX * 2],
    onActivate: () => {
      start.set(x.get());
    },
    onUpdate: (event) => {
      x.set(Math.max(0, start.get() + event.translationX));
    },
    onDeactivate: (event) => {
      const leaves = !event.canceled && x.get() + projectVelocity(event.velocityX) > width * 0.4;
      if (!leaves) {
        x.set(
          withSpring(0, {
            ...SNAP_BACK_SPRING,
            velocity: event.velocityX,
            overshootClamping: true,
          }),
        );
        return;
      }
      released.set(true);
      scheduleOnRN(snapHaptic);
      scheduleOnRN(onBack);
      x.set(
        withSpring(width, { ...SETTLE_SPRING, velocity: event.velocityX }, (finished) => {
          if (finished) scheduleOnRN(onGone);
        }),
      );
    },
  });

  const style = useAnimatedStyle(() =>
    reduced
      ? { opacity: 1 - Math.min(1, Math.max(0, x.get() / width)) }
      : { transform: [{ translateX: x.get() }] },
  );

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: theme.color("background"),
            zIndex: 1,
            pointerEvents: closing ? "none" : "auto",
          },
          style,
        ]}
      >
        <View style={local.header}>
          <IconButton icon="back" label="Back" color="foreground" onPress={onBack} />
          <View style={styles.grow} />
          {actions}
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={local.page}>
          {title.length > 0 ? (
            <Label size={32} weight="700" heading style={local.title}>
              {title}
            </Label>
          ) : null}
          {children}
        </ScrollView>
      </Animated.View>
    </GestureDetector>
  );
}

function NoteActions({ id, onDeleted }: { id: string; onDeleted: () => void }) {
  const store = useStore();
  const note = store.workspace.notes.find((item) => item.id === id);
  if (note === undefined) return null;
  return (
    <>
      <IconButton
        icon="pin"
        label={note.pinned ? "Unpin note" : "Pin note"}
        selected={note.pinned}
        color="theme-text-dim"
        onPress={() => store.patchNote(id, { pinned: !note.pinned })}
      />
      <IconButton
        icon="trash"
        label="Delete note"
        onPress={() => {
          store.trashNote(note);
          onDeleted();
        }}
      />
    </>
  );
}

function Card({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <View style={[local.card, { backgroundColor: theme.color("secondary", 0.55) }]}>
      {children}
    </View>
  );
}

function Home({ open }: { open: Open }) {
  const { workspace } = useStore();
  const notes = liveNotes(workspace);
  const pinned = notes.filter((note) => note.pinned);
  const recent = notes.filter((note) => !note.pinned).slice(0, 5);
  const due = tasksForDay(workspace.tasks, TODAY).filter((task) => !task.done);
  const late = due.filter((task) => task.due !== TODAY).length;
  const entry = workspace.journal[TODAY];

  return (
    <ScrollView contentContainerStyle={local.page}>
      <View style={local.homeHead}>
        <Label size={32} weight="700" heading style={styles.grow}>
          {dayLabelLong()}
        </Label>
        <IconButton icon="account" label="Account" onPress={() => open({ kind: "account" })} />
      </View>
      <Card>
        <Row
          tall
          icon="journal"
          title="Journal"
          detail={entry?.text && entry.text.length > 0 ? entry.text : "Nothing written today"}
          trailing={entry?.mood ? MOOD_OPTIONS[entry.mood].label : undefined}
          chevron="right"
          onPress={() => open({ kind: "journal" })}
        />
        <Row
          tall
          icon="tasks"
          iconColor={late > 0 ? "destructive" : "muted-foreground"}
          title="Tasks"
          detail={
            due.length === 0
              ? "Nothing due today"
              : `${plural(due.length, "task")} due${late > 0 ? `, ${late} overdue` : ""}`
          }
          chevron="right"
          onPress={() => open({ kind: "tasks" })}
        />
      </Card>
      {pinned.length > 0 ? (
        <>
          <SectionTitle>Pinned</SectionTitle>
          <Card>
            <SwipeNotes notes={pinned} open={open} />
          </Card>
        </>
      ) : null}
      <SectionTitle>Recent</SectionTitle>
      {recent.length === 0 ? (
        <Message>No notes yet. Tap the plus to write one.</Message>
      ) : (
        <Card>
          <SwipeNotes notes={recent} open={open} />
        </Card>
      )}
      {workspace.folders.length > 0 ? (
        <>
          <SectionTitle>Folders</SectionTitle>
          <Card>
            <FolderRows parentId={null} open={open} />
          </Card>
        </>
      ) : null}
      <SectionTitle>Library</SectionTitle>
      <Card>
        <Row icon="tags" title="Tags" chevron="right" onPress={() => open({ kind: "tags" })} />
        <Row
          icon="people"
          title="People"
          chevron="right"
          onPress={() => open({ kind: "people" })}
        />
        <Row icon="trash" title="Trash" chevron="right" onPress={() => open({ kind: "trash" })} />
      </Card>
    </ScrollView>
  );
}

function dayLabelLong(): string {
  return new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

function FolderRows({ parentId, open }: { parentId: string | null; open: Open }) {
  const { workspace } = useStore();
  return workspace.folders
    .filter((folder) => folder.parentId === parentId)
    .map((folder) => (
      <Row
        key={folder.id}
        icon="folder"
        title={folder.title}
        trailing={formatCount(countNotesInside(workspace, folder.id))}
        chevron="right"
        onPress={() => open({ kind: "folder", id: folder.id })}
      />
    ));
}

const ROW_REFLOW = LinearTransition.duration(180).easing(Easing.bezier(0.77, 0, 0.175, 1));
const ROW_EXIT = FadeOut.duration(120);
const ACTION_WIDTH = 72;
const REVEAL = ACTION_WIDTH * 2;

function SwipeNotes({ notes, open }: { notes: Note[]; open: Open }) {
  return (
    <Capped items={notes} render={(note) => <SwipeNote key={note.id} note={note} open={open} />} />
  );
}

function SwipeNote({ note, open }: { note: Note; open: Open }) {
  const store = useStore();
  const theme = useTheme();
  const x = useSharedValue(0);
  const start = useSharedValue(0);
  const [revealed, setRevealed] = useState(false);

  function close() {
    x.set(withSpring(0, SETTLE_SPRING));
    setRevealed(false);
  }

  const pan = usePanGesture({
    activeOffsetX: [-12, 12],
    failOffsetY: [-12, 12],
    onActivate: () => {
      start.set(x.get());
    },
    onUpdate: (event) => {
      const next = start.get() + event.translationX;
      x.set(next < -REVEAL ? -REVEAL + (next + REVEAL) * 0.25 : Math.min(0, next));
    },
    onDeactivate: (event) => {
      const opens = x.get() + projectVelocity(event.velocityX) < -REVEAL / 2;
      x.set(
        withSpring(opens ? -REVEAL : 0, {
          ...SNAP_BACK_SPRING,
          dampingRatio: 1,
          velocity: event.velocityX,
        }),
      );
      if (opens && start.get() === 0) scheduleOnRN(snapHaptic);
      scheduleOnRN(setRevealed, opens);
    },
  });
  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const actionStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: Math.max(0, REVEAL + x.get()) }],
  }));

  return (
    <Animated.View layout={ROW_REFLOW} exiting={ROW_EXIT} style={local.swipe}>
      <Animated.View
        accessibilityElementsHidden={!revealed}
        importantForAccessibility={revealed ? "auto" : "no-hide-descendants"}
        style={[local.swipeActions, { pointerEvents: revealed ? "auto" : "none" }, actionStyle]}
      >
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`${note.pinned ? "Unpin" : "Pin"} ${noteTitle(note)}`}
          onPress={() => {
            close();
            store.patchNote(note.id, { pinned: !note.pinned });
          }}
          style={[local.swipeAction, { backgroundColor: theme.color("muted") }]}
        >
          <Label size={14} weight="500">
            {note.pinned ? "Unpin" : "Pin"}
          </Label>
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={`Delete ${noteTitle(note)}`}
          onPress={() => store.trashNote(note)}
          style={[local.swipeAction, { backgroundColor: theme.color("destructive") }]}
        >
          <Label size={14} weight="500" color="destructive-foreground">
            Delete
          </Label>
        </PressableScale>
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View style={rowStyle}>
          <Row
            tall
            title={noteTitle(note)}
            detail={excerpt(note)}
            trailing={dayLabel(note.day)}
            onPress={() => (revealed ? close() : open({ kind: "note", id: note.id }))}
          />
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}

function ScreenBody({ screen, open }: { screen: Screen; open: Open }) {
  const { workspace } = useStore();
  function openNote(id: string) {
    open({ kind: "note", id });
  }
  const groups = taskGroups(workspace.tasks);
  switch (screen.kind) {
    case "folder": {
      const notes = liveNotes(workspace).filter((note) => note.folderId === screen.id);
      const nested = workspace.folders.some((folder) => folder.parentId === screen.id);
      return (
        <>
          {nested ? (
            <Card>
              <FolderRows parentId={screen.id} open={open} />
            </Card>
          ) : null}
          {notes.length > 0 ? (
            <View style={nested ? local.gap : undefined}>
              <Card>
                <SwipeNotes notes={notes} open={open} />
              </Card>
            </View>
          ) : (
            <Message>No notes in this folder. Tap the plus to add one.</Message>
          )}
        </>
      );
    }
    case "note": {
      const note = workspace.notes.find((item) => item.id === screen.id);
      return note ? <NoteEditor note={note} autoFocus={screen.fresh} /> : null;
    }
    case "day":
      return <EntryEditor day={screen.day} onOpenNote={openNote} />;
    case "tasks":
      if (groups.length === 0) return <Message>No tasks yet. Add one below.</Message>;
      return groups.map((group) => (
        <View key={group.label}>
          <SectionTitle count={group.tasks.length}>{group.label}</SectionTitle>
          <Card>
            <Capped
              items={group.tasks}
              render={(task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  showDue={group.label !== "Today"}
                  onOpenNote={openNote}
                />
              )}
            />
          </Card>
        </View>
      ));
    case "journal":
      return (
        <Card>
          {Array.from({ length: 21 }, (_, index) => shiftDay(TODAY, -index))
            .filter((day) => day === TODAY || workspace.journal[day] !== undefined)
            .map((day) => {
              const entry = workspace.journal[day];
              return (
                <Row
                  key={day}
                  tall
                  title={dayLabel(day)}
                  detail={entry?.text || "Nothing written"}
                  trailing={entry?.mood ? MOOD_OPTIONS[entry.mood].label : undefined}
                  onPress={() => open({ kind: "day", day })}
                />
              );
            })}
        </Card>
      );
    case "tags":
      return <ReferenceList kind="tag" onOpenNote={openNote} />;
    case "people":
      return <ReferenceList kind="person" onOpenNote={openNote} />;
    case "trash":
      return <TrashList />;
    case "account":
      return <AccountPanel />;
  }
}

const local = StyleSheet.create({
  page: { paddingBottom: 32 },
  header: { flexDirection: "row", alignItems: "center", height: 52, paddingHorizontal: 6 },
  homeHead: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 16,
    paddingRight: 8,
    paddingTop: 12,
    paddingBottom: 16,
  },
  title: { paddingHorizontal: 16, paddingBottom: 12 },
  card: { marginHorizontal: 12, borderRadius: 18, overflow: "hidden" },
  gap: { paddingTop: 12 },
  bar: { flexDirection: "row", gap: 8, paddingHorizontal: 12, paddingTop: 12 },
  searchButton: {
    flex: 1,
    height: 48,
    borderRadius: 24,
    paddingHorizontal: 18,
    justifyContent: "center",
  },
  swipe: { overflow: "hidden" },
  swipeActions: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: REVEAL,
    flexDirection: "row",
  },
  swipeAction: { width: ACTION_WIDTH, alignItems: "center", justifyContent: "center" },
});
