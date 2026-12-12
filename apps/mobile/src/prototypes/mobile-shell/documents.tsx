import { useRef, useState } from "react";
import { StyleSheet, View } from "react-native";
import type { DateKey } from "@skriuw/renderer-core/journal/dates";
import { formatLongDate } from "@skriuw/renderer-core/journal/dates";
import { THEME_OPTIONS } from "../../shell/theme-model";
import { useTheme } from "../../shell/theme";
import {
  dayLabel,
  excerpt,
  liveNotes,
  nextId,
  noteTitle,
  plural,
  references,
  searchWorkspace,
  type Block,
  type BlockKind,
  type Note,
  type ReferenceKind,
} from "./data";
import { useStore } from "./store";
import {
  Capped,
  Check,
  Chip,
  GrowingInput,
  Label,
  MoodScale,
  Row,
  SectionTitle,
  TaskRow,
  styles,
  type InputHandle,
} from "./ui";

const TITLE = { fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: -0.5 } as const;
const BODY = { fontSize: 17, lineHeight: 26 } as const;
const HEADING = { fontSize: 20, lineHeight: 28, fontWeight: "600" } as const;

const KIND_LABELS: [BlockKind, string][] = [
  ["text", "Text"],
  ["heading", "Heading"],
  ["check", "Checklist"],
];

export function NoteEditor({ note, autoFocus }: { note: Note; autoFocus?: boolean }) {
  const store = useStore();
  const inputs = useRef(new Map<string, InputHandle>());
  const [focusedId, setFocusedId] = useState<string | null>(null);

  function setBlocks(blocks: Block[]) {
    store.patchNote(note.id, { blocks });
  }

  function focusSoon(id: string | undefined) {
    if (id !== undefined) setTimeout(() => inputs.current.get(id)?.focus(), 30);
  }

  function edit(block: Block, text: string) {
    if (!text.includes("\n")) {
      setBlocks(note.blocks.map((item) => (item.id === block.id ? { ...item, text } : item)));
      return;
    }
    const [head = "", ...tail] = text.split("\n");
    const kind: BlockKind = block.kind === "check" || block.kind === "checked" ? "check" : "text";
    const added = tail.map((line): Block => ({ id: nextId("block"), kind, text: line }));
    setBlocks(
      note.blocks.flatMap((item) =>
        item.id === block.id ? [{ ...item, text: head }, ...added] : [item],
      ),
    );
    focusSoon(added.at(-1)?.id);
  }

  function removeEmpty(index: number) {
    const block = note.blocks[index];
    if (block === undefined || block.text.length > 0 || note.blocks.length === 1) return;
    focusSoon(note.blocks[Math.max(0, index - 1)]?.id);
    setBlocks(note.blocks.filter((item) => item.id !== block.id));
  }

  function setKind(id: string, kind: BlockKind) {
    setBlocks(note.blocks.map((item) => (item.id === id ? { ...item, kind } : item)));
    focusSoon(id);
  }

  return (
    <View style={local.page}>
      <GrowingInput
        accessibilityLabel="Note title"
        placeholder="Untitled"
        autoFocus={autoFocus}
        value={note.title}
        onChangeText={(text) => {
          if (text.includes("\n")) focusSoon(note.blocks[0]?.id);
          store.patchNote(note.id, { title: text.replaceAll("\n", "") });
        }}
        textStyle={TITLE}
      />
      <Label size={14} color="muted-foreground" style={local.meta}>
        {[dayLabel(note.day), ...note.tags.map((tag) => `#${tag}`), ...note.people].join(", ")}
      </Label>
      {note.blocks.map((block, index) => {
        const checkable = block.kind === "check" || block.kind === "checked";
        return (
          <View key={block.id}>
            <View style={checkable ? local.checkLine : local.line}>
              {checkable ? (
                <View style={local.checkSlot}>
                  <Check
                    checked={block.kind === "checked"}
                    label={block.text.length === 0 ? "Checklist item" : block.text}
                    onPress={() =>
                      setBlocks(
                        note.blocks.map((item) =>
                          item.id === block.id
                            ? { ...item, kind: block.kind === "checked" ? "check" : "checked" }
                            : item,
                        ),
                      )
                    }
                  />
                </View>
              ) : null}
              <View style={styles.grow}>
                <GrowingInput
                  ref={(input) => {
                    if (input) inputs.current.set(block.id, input);
                    else inputs.current.delete(block.id);
                  }}
                  accessibilityLabel={`Paragraph ${index + 1}`}
                  placeholder={
                    index === 0 && note.blocks.length === 1 ? "Start writing" : undefined
                  }
                  value={block.text}
                  onFocus={() => setFocusedId(block.id)}
                  onChangeText={(text) => edit(block, text)}
                  onKeyPress={(event) => {
                    if (event.nativeEvent.key === "Backspace") removeEmpty(index);
                  }}
                  textStyle={block.kind === "heading" ? HEADING : BODY}
                />
              </View>
            </View>
            {focusedId === block.id ? (
              <View style={local.kinds}>
                {KIND_LABELS.map(([kind, label]) => (
                  <Chip
                    key={kind}
                    label={label}
                    selected={kind === (block.kind === "checked" ? "check" : block.kind)}
                    onPress={() => setKind(block.id, kind)}
                  />
                ))}
              </View>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

type EntryProps = { day: DateKey; onOpenNote: (id: string) => void; heading?: boolean };

export function EntryEditor({ day, onOpenNote, heading = true }: EntryProps) {
  const store = useStore();
  const entry = store.workspace.journal[day] ?? { mood: null, text: "" };
  const touched = liveNotes(store.workspace).filter((note) => note.day === day);
  return (
    <View>
      <View style={local.page}>
        {heading ? (
          <View style={local.entryHeading}>
            <Label size={28} weight="700" heading>
              {dayLabel(day)}
            </Label>
            <Label size={14} color="muted-foreground">
              {formatLongDate(day)}
            </Label>
          </View>
        ) : null}
        <MoodScale mood={entry.mood} onChange={(mood) => store.patchEntry(day, { mood })} />
        <View style={local.entryBody}>
          <GrowingInput
            accessibilityLabel="Journal entry"
            placeholder="Write about this day"
            value={entry.text}
            onChangeText={(text) => store.patchEntry(day, { text })}
            textStyle={BODY}
          />
        </View>
      </View>
      {heading && touched.length > 0 ? (
        <>
          <SectionTitle>Notes from this day</SectionTitle>
          <NoteRows notes={touched} onOpen={onOpenNote} />
        </>
      ) : null}
    </View>
  );
}

type NoteRowsProps = { notes: Note[]; onOpen: (id: string) => void; indent?: number };

export function NoteRows({ notes, onOpen, indent }: NoteRowsProps) {
  return (
    <Capped
      items={notes}
      render={(note) => (
        <Row
          key={note.id}
          tall
          indent={indent}
          title={noteTitle(note)}
          detail={excerpt(note)}
          trailing={dayLabel(note.day)}
          onPress={() => onOpen(note.id)}
        />
      )}
    />
  );
}

type ReferenceProps = { kind: ReferenceKind; onOpenNote: (id: string) => void };

export function ReferenceList({ kind, onOpenNote }: ReferenceProps) {
  const store = useStore();
  const [open, setOpen] = useState<string | null>(null);
  const groups = references(store.workspace, kind);
  if (groups.length === 0) {
    return (
      <Message>
        {kind === "tag"
          ? "No tags yet. Type #tag in a note and it shows up here."
          : "No people yet. Type $person in a note and they show up here."}
      </Message>
    );
  }
  return (
    <Capped
      items={groups}
      render={([name, notes]) => (
        <View key={name}>
          <Row
            wrap
            title={name}
            icon={kind === "tag" ? "tags" : "people"}
            trailing={plural(notes.length, "note")}
            chevron={open === name ? "down" : "right"}
            onPress={() => setOpen(open === name ? null : name)}
          />
          {open === name ? <NoteRows notes={notes} onOpen={onOpenNote} indent={1} /> : null}
        </View>
      )}
    />
  );
}

export function TrashList() {
  const store = useStore();
  const trashed = store.workspace.notes.filter((note) => note.trashed);
  if (trashed.length === 0) {
    return <Message>Trash is empty. Deleted notes stay here until you remove them.</Message>;
  }
  return (
    <Capped
      items={trashed}
      render={(note) => (
        <Row
          key={note.id}
          tall
          wrap
          title={noteTitle(note)}
          detail={excerpt(note)}
          trailing="Restore"
          label={`Restore ${noteTitle(note)}`}
          onPress={() => store.patchNote(note.id, { trashed: false })}
        />
      )}
    />
  );
}

export function AccountPanel() {
  const theme = useTheme();
  const { workspace } = useStore();
  return (
    <View>
      <SectionTitle>Appearance</SectionTitle>
      <View style={[styles.wrap, local.inset]}>
        <Chip
          label="System"
          selected={theme.preference === "system"}
          onPress={() => theme.setPreference("system")}
        />
        {THEME_OPTIONS.map((option) => (
          <Chip
            key={option.name}
            label={option.label}
            selected={theme.preference === option.name}
            onPress={() => theme.setPreference(option.name)}
          />
        ))}
      </View>
      <SectionTitle>On this phone</SectionTitle>
      <Message>
        {[
          plural(liveNotes(workspace).length, "note"),
          plural(workspace.tasks.length, "task"),
          plural(Object.keys(workspace.journal).length, "journal day"),
        ].join(", ")}
      </Message>
    </View>
  );
}

export function Message({ children }: { children: string }) {
  return (
    <Label size={15} color="muted-foreground" style={local.message}>
      {children}
    </Label>
  );
}

type SearchProps = {
  query: string;
  onOpenNote: (id: string) => void;
  onOpenDay: (day: DateKey) => void;
};

export function SearchResults({ query, onOpenNote, onOpenDay }: SearchProps) {
  const { workspace } = useStore();
  const hits = searchWorkspace(workspace, query);
  if (query.trim().length === 0) {
    return (
      <>
        <SectionTitle>Recent notes</SectionTitle>
        <NoteRows notes={liveNotes(workspace).slice(0, 6)} onOpen={onOpenNote} />
      </>
    );
  }
  if (hits.notes.length + hits.tasks.length + hits.days.length === 0) {
    return <Message>{`No results for "${query.trim()}". Try a shorter word.`}</Message>;
  }
  return (
    <>
      {hits.notes.length > 0 ? (
        <>
          <SectionTitle count={hits.notes.length}>Notes</SectionTitle>
          <NoteRows notes={hits.notes} onOpen={onOpenNote} />
        </>
      ) : null}
      {hits.tasks.length > 0 ? (
        <>
          <SectionTitle count={hits.tasks.length}>Tasks</SectionTitle>
          <Capped
            items={hits.tasks}
            render={(task) => <TaskRow key={task.id} task={task} onOpenNote={onOpenNote} />}
          />
        </>
      ) : null}
      {hits.days.length > 0 ? (
        <>
          <SectionTitle count={hits.days.length}>Journal</SectionTitle>
          {hits.days.map((day) => (
            <Row
              key={day}
              tall
              title={dayLabel(day)}
              detail={workspace.journal[day]?.text}
              onPress={() => onOpenDay(day)}
            />
          ))}
        </>
      ) : null}
    </>
  );
}

const local = StyleSheet.create({
  page: { paddingHorizontal: 20, paddingTop: 8 },
  meta: { paddingTop: 4, paddingBottom: 16 },
  line: { paddingBottom: 10 },
  checkLine: { flexDirection: "row", paddingVertical: 9 },
  checkSlot: { marginLeft: -11, marginTop: -9, marginBottom: -9 },
  kinds: { flexDirection: "row", gap: 8, paddingBottom: 12 },
  entryHeading: { paddingBottom: 16 },
  entryBody: { paddingTop: 16 },
  inset: { paddingHorizontal: 16, paddingTop: 6 },
  message: { paddingHorizontal: 16, paddingVertical: 12 },
});
