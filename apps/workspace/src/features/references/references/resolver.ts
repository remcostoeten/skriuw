import type { RendererState } from "@skriuw/renderer-core/store/types";
import { formatLongDate, isDateKey } from "@skriuw/renderer-core/journal/dates";
import type { MentionKind } from "@skriuw/renderer-core/references/calendar-mentions";
import { eventMentionSource } from "./event-source";

export type CalendarMentions = "open" | "inert";

const PREFIXES: Record<MentionKind, string> = {
  tag: "#",
  person: "$",
  note: "@",
  day: "",
  event: "",
};

const NOUNS: Record<MentionKind, string> = {
  tag: "Tag",
  person: "Person",
  note: "Note",
  day: "Day",
  event: "Event",
};

export type ResolvedReference = {
  label: string;
  availability: "resolved" | "unavailable" | "unresolved" | "inert";
};

export function resolveReference(
  state: RendererState,
  kind: MentionKind,
  targetId: string,
  fallbackLabel: string,
  calendarMentions: CalendarMentions = "open",
): ResolvedReference {
  if (kind === "day") {
    if (!isDateKey(targetId)) return { label: fallbackLabel, availability: "unresolved" };
    const availability = calendarMentions === "open" ? "resolved" : "inert";
    return { label: fallbackLabel || targetId, availability };
  }
  if (kind === "event") {
    const source = calendarMentions === "open" ? eventMentionSource() : null;
    if (source === null) return { label: fallbackLabel, availability: "inert" };
    const shown = source.describe(targetId);
    if (shown === null) return { label: fallbackLabel, availability: "resolved" };
    return shown.missing
      ? { label: fallbackLabel, availability: "unresolved" }
      : { label: shown.label, availability: "resolved" };
  }
  if (kind === "tag") {
    const tag = state.tags.get(targetId);
    return tag
      ? { label: tag.name, availability: "resolved" }
      : { label: fallbackLabel, availability: "unresolved" };
  }
  if (kind === "person") {
    const person = state.people.get(targetId);
    return person
      ? { label: person.name, availability: "resolved" }
      : { label: fallbackLabel, availability: "unresolved" };
  }
  if (state.nodes.has(targetId)) {
    const title = state.nodes.get(targetId)?.title ?? fallbackLabel;
    return { label: title, availability: "resolved" };
  }
  const trashed = state.sourceNodes.get(targetId);
  if (trashed) {
    return { label: trashed.title, availability: "unavailable" };
  }
  return { label: fallbackLabel, availability: "unresolved" };
}

export function referenceText(kind: MentionKind, resolved: ResolvedReference): string {
  return `${PREFIXES[kind]}${resolved.label}`;
}

export function referenceAriaLabel(kind: MentionKind, resolved: ResolvedReference): string {
  const noun = NOUNS[kind];
  if (resolved.availability === "unavailable") {
    return `${noun} ${resolved.label}, unavailable`;
  }
  if (resolved.availability === "unresolved") {
    return `${noun} ${resolved.label}, no longer exists`;
  }
  const isDay = kind === "day" && isDateKey(resolved.label);
  return `${noun} ${isDay ? formatLongDate(resolved.label) : resolved.label}`;
}
