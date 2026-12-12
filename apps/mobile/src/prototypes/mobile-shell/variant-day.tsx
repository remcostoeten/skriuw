import { useEffect, useLayoutEffect, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import {
  mondayFirstWeekday,
  parseDateKey,
  shiftDay,
  weekStart,
  type DateKey,
} from "@skriuw/renderer-core/journal/dates";
import { MOOD_OPTIONS } from "../../features/journal/model";
import { AXIS_LOCK_PX } from "../../shell/edge-swipe";
import { snapHaptic, tickHaptic } from "../../shell/haptics";
import {
  SETTLE_SPRING,
  SHEET_CURVE,
  SNAP_BACK_SPRING,
  STATE_MS,
  projectVelocity,
} from "../../shell/motion";
import { PressableScale } from "../../shell/pressable-scale";
import { useTheme } from "../../shell/theme";
import { TODAY, dayLabel, liveNotes, taskGroups, tasksForDay } from "./data";
import {
  AccountPanel,
  EntryEditor,
  Message,
  NoteEditor,
  NoteRows,
  ReferenceList,
  SearchResults,
  TrashList,
} from "./documents";
import { useStage } from "./stage";
import { useStore } from "./store";
import {
  Capped,
  Chip,
  Field,
  IconButton,
  Label,
  SectionTitle,
  TaskRow,
  UndoBar,
  styles,
} from "./ui";

type Capture = "note" | "task" | "journal";
type Shelf = "notes" | "tasks" | "folders" | "tags" | "people" | "trash" | "account";

const CAPTURES: [Capture, string, string][] = [
  ["task", "Task", "Add a task"],
  ["note", "Note", "Start a note"],
  ["journal", "Journal", "Add to the journal"],
];

const SHELVES: [Shelf, string][] = [
  ["notes", "Notes"],
  ["tasks", "Tasks"],
  ["folders", "Folders"],
  ["tags", "Tags"],
  ["people", "People"],
  ["trash", "Trash"],
  ["account", "Account"],
];

const DAY_MS = 86_400_000;
const WEEKDAYS = ["M", "T", "W", "T", "F", "S", "S"];

export function DayVariant() {
  const store = useStore();
  const stage = useStage();
  const theme = useTheme();
  const [day, setDay] = useState<DateKey>(TODAY);
  const [all, setAll] = useState(false);
  const [shelf, setShelf] = useState<Shelf>("notes");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState("");
  const [capture, setCapture] = useState<Capture>("task");
  const [openId, setOpenId] = useState<string | null>(null);
  const note = store.workspace.notes.find((item) => item.id === openId);
  const placeholder = CAPTURES.find(([kind]) => kind === capture)?.[2] ?? "";

  function submit() {
    const text = draft.trim();
    if (text.length === 0) return;
    snapHaptic();
    setDraft("");
    if (capture === "task") {
      store.createTask(text, day);
      return;
    }
    if (capture === "note") {
      const id = store.createNote(null, text);
      store.patchNote(id, { day });
      return;
    }
    const before = store.workspace.journal[day]?.text ?? "";
    store.patchEntry(day, { text: before.length === 0 ? text : `${before}\n${text}` });
  }

  return (
    <View style={[styles.fill, { backgroundColor: theme.color("background") }]}>
      <View style={local.head}>
        <Label size={22} weight="700" heading lines={1} style={styles.grow}>
          {all ? "Everything" : monthTitle(day)}
        </Label>
        {!all && day !== TODAY ? (
          <Chip label="Today" selected={false} onPress={() => setDay(TODAY)} />
        ) : null}
        <Chip
          label={all ? "Back to day" : "Everything"}
          selected={false}
          icon={all ? "journal" : "notes"}
          onPress={() => setAll(!all)}
        />
      </View>

      {all ? (
        <>
          {query.length === 0 ? (
            <View style={[styles.wrap, local.shelves]}>
              {SHELVES.map(([kind, label]) => (
                <Chip
                  key={kind}
                  label={label}
                  selected={kind === shelf}
                  onPress={() => setShelf(kind)}
                />
              ))}
            </View>
          ) : null}
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={local.page}>
            {query.length === 0 ? (
              <ShelfBody shelf={shelf} onOpenNote={setOpenId} />
            ) : (
              <SearchResults
                query={query}
                onOpenNote={setOpenId}
                onOpenDay={(next) => {
                  setDay(next);
                  setAll(false);
                  setQuery("");
                }}
              />
            )}
          </ScrollView>
        </>
      ) : (
        <>
          <WeekStrip day={day} onSelect={setDay} />
          <DayPager day={day} onStep={setDay} onOpenNote={setOpenId} />
        </>
      )}

      <KeyboardStickyView offset={{ opened: stage.bottom }}>
        <View
          style={[
            local.composer,
            { paddingBottom: 12 + stage.bottom, backgroundColor: theme.color("theme-bg-deep") },
          ]}
        >
          {all ? (
            <Field
              leading="search"
              accessibilityLabel="Search notes, tasks and journal"
              placeholder="Search everything"
              value={query}
              onChangeText={setQuery}
              onKeyPress={(event) => {
                if (event.nativeEvent.key === "Escape") setQuery("");
              }}
            />
          ) : (
            <>
              <View style={local.captures}>
                {CAPTURES.map(([kind, label]) => (
                  <Chip
                    key={kind}
                    label={label}
                    a11yLabel={`Capture as ${label.toLowerCase()}`}
                    selected={kind === capture}
                    onPress={() => setCapture(kind)}
                  />
                ))}
                <View style={styles.grow} />
                <Label size={13} color="muted-foreground" style={local.target}>
                  {dayLabel(day)}
                </Label>
              </View>
              <View style={local.draft}>
                <View style={styles.grow}>
                  <Field
                    accessibilityLabel={placeholder}
                    placeholder={placeholder}
                    value={draft}
                    onChangeText={setDraft}
                    submitBehavior="submit"
                    returnKeyType="done"
                    onSubmitEditing={submit}
                  />
                </View>
                <IconButton
                  icon="plus"
                  label="Add"
                  size={48}
                  fill={draft.trim().length > 0 ? "accent-ink" : "secondary"}
                  color={draft.trim().length > 0 ? "accent-ink-foreground" : "muted-foreground"}
                  onPress={submit}
                />
              </View>
            </>
          )}
        </View>
      </KeyboardStickyView>

      {note ? <NoteSheet key={note.id} noteId={note.id} onGone={() => setOpenId(null)} /> : null}
      <UndoBar bottom={(all ? 80 : 124) + stage.bottom} />
    </View>
  );
}

function monthTitle(day: DateKey): string {
  return parseDateKey(day).toLocaleDateString("en-GB", { month: "long" });
}

type WeekProps = { day: DateKey; onSelect: (day: DateKey) => void };

function WeekStrip({ day, onSelect }: WeekProps) {
  const { workspace } = useStore();
  const theme = useTheme();
  const monday = weekStart(day);
  const days = WEEKDAYS.map((_, index) => shiftDay(monday, index));

  function week(amount: number) {
    tickHaptic();
    onSelect(shiftDay(day, amount * 7));
  }

  const pan = usePanGesture({
    activeOffsetX: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    failOffsetY: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    onDeactivate: (event) => {
      const travelled = event.translationX + projectVelocity(event.velocityX);
      if (!event.canceled && Math.abs(travelled) > 60) {
        scheduleOnRN(week, travelled < 0 ? 1 : -1);
      }
    },
  });

  return (
    <GestureDetector gesture={pan}>
      <View style={local.week}>
        {days.map((item) => {
          const selected = item === day;
          const mood = workspace.journal[item]?.mood ?? null;
          const open = tasksForDay(workspace.tasks, item).some((task) => !task.done);
          return (
            <PressableScale
              key={item}
              accessibilityRole="button"
              accessibilityLabel={`${dayLabel(item)}${open ? ", has open tasks" : ""}`}
              accessibilityState={{ selected }}
              onPress={() => onSelect(item)}
              style={[
                local.weekDay,
                {
                  backgroundColor: theme.color(
                    selected ? "accent-ink" : "secondary",
                    selected ? 1 : 0,
                  ),
                },
              ]}
            >
              <Label size={12} color={selected ? "accent-ink-foreground" : "muted-foreground"}>
                {WEEKDAYS[mondayFirstWeekday(item)]}
              </Label>
              <Label
                size={18}
                weight={item === TODAY ? "700" : "500"}
                color={selected ? "accent-ink-foreground" : "foreground"}
              >
                {parseDateKey(item).getDate()}
              </Label>
              <View style={local.marks}>
                {mood ? (
                  <View
                    style={[local.mark, { backgroundColor: theme.color(MOOD_OPTIONS[mood].token) }]}
                  />
                ) : null}
                {open ? (
                  <View
                    style={[
                      local.taskMark,
                      {
                        backgroundColor: theme.color(
                          selected ? "accent-ink-foreground" : "muted-foreground",
                        ),
                      },
                    ]}
                  />
                ) : null}
              </View>
            </PressableScale>
          );
        })}
      </View>
    </GestureDetector>
  );
}

type PagerProps = {
  day: DateKey;
  onStep: (day: DateKey) => void;
  onOpenNote: (id: string) => void;
};

function dayIndex(day: DateKey): number {
  const milliseconds = parseDateKey(day).getTime() - parseDateKey(TODAY).getTime();
  return Math.round(milliseconds / DAY_MS);
}

function DayPager({ day, onStep, onOpenNote }: PagerProps) {
  const { width } = useStage();
  const index = dayIndex(day);
  const x = useSharedValue(-index * width);
  const start = useSharedValue(0);
  const target = useSharedValue(-index * width);

  useLayoutEffect(() => {
    const resting = -index * width;
    if (target.get() === resting) return;
    target.set(resting);
    x.set(resting);
  }, [index, target, width, x]);

  function commit(next: number) {
    tickHaptic();
    onStep(shiftDay(TODAY, next));
  }

  const pan = usePanGesture({
    activeOffsetX: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    failOffsetY: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    onActivate: () => {
      start.set(x.get());
    },
    onUpdate: (event) => {
      x.set(start.get() + event.translationX);
    },
    onDeactivate: (event) => {
      const projected = -(x.get() + projectVelocity(event.velocityX)) / width - index;
      const step = event.canceled || Math.abs(projected) < 0.35 ? 0 : projected > 0 ? 1 : -1;
      const resting = -(index + step) * width;
      target.set(resting);
      x.set(withSpring(resting, { ...SETTLE_SPRING, velocity: event.velocityX }));
      if (step !== 0) scheduleOnRN(commit, index + step);
    },
  });

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));

  return (
    <GestureDetector gesture={pan}>
      <View style={local.pager}>
        <Animated.View style={[styles.fill, style]}>
          {[index - 1, index, index + 1].map((position) => (
            <View
              key={position}
              accessibilityElementsHidden={position !== index}
              importantForAccessibility={position === index ? "auto" : "no-hide-descendants"}
              style={[
                StyleSheet.absoluteFill,
                { width, transform: [{ translateX: position * width }] },
              ]}
            >
              <DayPage day={shiftDay(TODAY, position)} onOpenNote={onOpenNote} />
            </View>
          ))}
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

function DayPage({ day, onOpenNote }: { day: DateKey; onOpenNote: (id: string) => void }) {
  const { workspace } = useStore();
  const tasks = tasksForDay(workspace.tasks, day);
  const notes = liveNotes(workspace).filter((note) => note.day === day);
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={local.page}>
      <View style={local.dayTitle}>
        <Label size={28} weight="700" heading>
          {dayLabel(day)}
        </Label>
      </View>
      <EntryEditor day={day} heading={false} onOpenNote={onOpenNote} />
      <SectionTitle count={tasks.filter((task) => !task.done).length}>Tasks</SectionTitle>
      {tasks.length === 0 ? (
        <Message>No tasks for this day.</Message>
      ) : (
        <Capped
          items={tasks}
          render={(task) => (
            <TaskRow key={task.id} task={task} showDue={false} onOpenNote={onOpenNote} />
          )}
        />
      )}
      <SectionTitle count={notes.length}>Notes</SectionTitle>
      {notes.length === 0 ? (
        <Message>No notes from this day.</Message>
      ) : (
        <NoteRows notes={notes} onOpen={onOpenNote} />
      )}
    </ScrollView>
  );
}

function ShelfBody({ shelf, onOpenNote }: { shelf: Shelf; onOpenNote: (id: string) => void }) {
  const { workspace } = useStore();
  const notes = liveNotes(workspace);
  const groups = taskGroups(workspace.tasks);
  switch (shelf) {
    case "notes": {
      if (notes.length === 0) return <Message>No notes yet. Add one from a day.</Message>;
      const days = [...new Set(notes.map((note) => note.day))].sort().reverse();
      return (
        <Capped
          items={days}
          render={(day) => (
            <View key={day}>
              <SectionTitle>{dayLabel(day)}</SectionTitle>
              <NoteRows notes={notes.filter((note) => note.day === day)} onOpen={onOpenNote} />
            </View>
          )}
        />
      );
    }
    case "tasks":
      if (groups.length === 0) return <Message>No tasks yet. Add one from a day.</Message>;
      return groups.map((group) => (
        <View key={group.label}>
          <SectionTitle count={group.tasks.length}>{group.label}</SectionTitle>
          <Capped
            items={group.tasks}
            render={(task) => <TaskRow key={task.id} task={task} onOpenNote={onOpenNote} />}
          />
        </View>
      ));
    case "folders":
      if (workspace.folders.length === 0) {
        return <Message>No folders yet. Folders from your computer show up here.</Message>;
      }
      return workspace.folders.map((folder) => (
        <View key={folder.id}>
          <SectionTitle>{folder.title}</SectionTitle>
          {notes.some((note) => note.folderId === folder.id) ? (
            <NoteRows
              notes={notes.filter((note) => note.folderId === folder.id)}
              onOpen={onOpenNote}
            />
          ) : (
            <Message>No notes directly in this folder.</Message>
          )}
        </View>
      ));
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

function NoteSheet({ noteId, onGone }: { noteId: string; onGone: () => void }) {
  const store = useStore();
  const stage = useStage();
  const theme = useTheme();
  const reduced = useReducedMotion();
  const y = useSharedValue(stage.height);
  const start = useSharedValue(0);
  const [closing, setClosing] = useState(false);
  const note = store.workspace.notes.find((item) => item.id === noteId);

  useEffect(() => {
    y.set(
      withTiming(0, {
        duration: reduced ? STATE_MS : 280,
        easing: SHEET_CURVE,
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [reduced, y]);

  function leave() {
    setClosing(true);
    y.set(
      withTiming(
        stage.height,
        {
          duration: reduced ? STATE_MS : 240,
          easing: SHEET_CURVE,
          reduceMotion: ReduceMotion.Never,
        },
        (finished) => {
          if (finished) scheduleOnRN(onGone);
        },
      ),
    );
  }

  const pan = usePanGesture({
    activeOffsetY: AXIS_LOCK_PX,
    failOffsetX: [-AXIS_LOCK_PX, AXIS_LOCK_PX],
    onActivate: () => {
      start.set(y.get());
    },
    onUpdate: (event) => {
      y.set(Math.max(0, start.get() + event.translationY));
    },
    onDeactivate: (event) => {
      const projected = y.get() + projectVelocity(event.velocityY);
      if (event.canceled || projected <= stage.height * 0.35) {
        y.set(
          withSpring(0, {
            ...SNAP_BACK_SPRING,
            velocity: event.velocityY,
            overshootClamping: true,
          }),
        );
        return;
      }
      scheduleOnRN(snapHaptic);
      scheduleOnRN(setClosing, true);
      y.set(
        withSpring(stage.height, { ...SETTLE_SPRING, velocity: event.velocityY }, (finished) => {
          if (finished) scheduleOnRN(onGone);
        }),
      );
    },
  });

  const style = useAnimatedStyle(() =>
    reduced
      ? { opacity: 1 - Math.min(1, Math.max(0, y.get() / stage.height)) }
      : { transform: [{ translateY: y.get() }] },
  );

  if (note === undefined) return null;
  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: theme.color("background"), pointerEvents: closing ? "none" : "auto" },
        style,
      ]}
    >
      <GestureDetector gesture={pan}>
        <View style={local.sheetHead}>
          <View style={[local.grabber, { backgroundColor: theme.color("muted") }]} />
          <View style={local.sheetBar}>
            <IconButton
              icon="close"
              label="Close note"
              color="foreground"
              onPress={() => leave()}
            />
            <View style={styles.grow} />
            <IconButton
              icon="pin"
              label={note.pinned ? "Unpin note" : "Pin note"}
              selected={note.pinned}
              color="theme-text-dim"
              onPress={() => store.patchNote(noteId, { pinned: !note.pinned })}
            />
            <IconButton
              icon="trash"
              label="Delete note"
              onPress={() => {
                store.trashNote(note);
                leave();
              }}
            />
          </View>
        </View>
      </GestureDetector>
      <View style={styles.fill}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={local.page}>
          <NoteEditor note={note} />
        </ScrollView>
      </View>
    </Animated.View>
  );
}

const local = StyleSheet.create({
  page: { paddingBottom: 32 },
  head: {
    minHeight: 60,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
  },
  week: { flexDirection: "row", gap: 2, paddingHorizontal: 10, paddingBottom: 8 },
  weekDay: { flex: 1, minHeight: 68, alignItems: "center", paddingTop: 8, borderRadius: 14 },
  marks: { flexDirection: "row", gap: 3, alignItems: "center", height: 10 },
  mark: { width: 6, height: 6, borderRadius: 3 },
  taskMark: { width: 8, height: 2, borderRadius: 1 },
  pager: { flex: 1, minHeight: 0, overflow: "hidden" },
  dayTitle: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 4 },
  composer: { paddingHorizontal: 12, paddingTop: 12, gap: 10 },
  captures: { flexDirection: "row", alignItems: "center", gap: 8 },
  target: { paddingRight: 8 },
  draft: { flexDirection: "row", gap: 8 },
  shelves: { paddingHorizontal: 16, paddingVertical: 6 },
  sheetHead: { paddingTop: 8 },
  grabber: { alignSelf: "center", width: 40, height: 4, borderRadius: 2 },
  sheetBar: { flexDirection: "row", paddingHorizontal: 6 },
});
