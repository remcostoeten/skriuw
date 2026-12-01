import { Schema, type NodeSpec } from "prosemirror-model";
import { describe, expect, test } from "vitest";
import {
  parseProductMarkdown,
  parseProductMarkdownWithImages,
  productSchema,
  serializeProductMarkdown,
} from "@/features/editor/schema";
import { isOpenableExternalUrl } from "@/platform/runtime/external-links";

type Mention = { kind: string; id: string; label: string };

const DAY = { kind: "day", id: "2026-11-30", label: "2026-11-30" };
const EVENT = { kind: "event", id: "dentist", label: "Dentist" };
const OCCURRENCE = { kind: "event", id: "standup@2026-11-30T09:00:00", label: "Standup" };

function documentOf(...mentions: Mention[]) {
  return productSchema.nodeFromJSON({
    type: "doc",
    content: mentions.map((attrs) => ({
      type: "paragraph",
      content: [
        { type: "text", text: "See " },
        { type: "mention_ref", attrs },
        { type: "text", text: " then" },
      ],
    })),
  });
}

function mentionsIn(markdown: string): Mention[] {
  const found: Mention[] = [];
  parseProductMarkdown(markdown).descendants((node) => {
    if (node.type.name !== "mention_ref") return;
    const { kind, id, label } = node.attrs;
    found.push({ kind, id, label });
  });
  return found;
}

function roundTrip(...mentions: Mention[]) {
  return parseProductMarkdownWithImages(
    serializeProductMarkdown(documentOf(...mentions)),
    new Set(),
  ).toJSON();
}

test("a day mention survives a raw Markdown round trip", () => {
  expect(roundTrip(DAY)).toEqual(documentOf(DAY).toJSON());
});

test("an event mention survives a raw Markdown round trip, with and without on", () => {
  expect(roundTrip(EVENT, OCCURRENCE)).toEqual(documentOf(EVENT, OCCURRENCE).toJSON());
});

test("a title with brackets, a backslash and a newline survives", () => {
  const titled = { ...EVENT, label: "A [b] \\ c *d* `e` _f_" };
  expect(roundTrip(titled)).toEqual(documentOf(titled).toJSON());
  const lines = { ...EVENT, label: "A\nb" };
  expect(roundTrip(lines)).toEqual(documentOf({ ...EVENT, label: "A b" }).toJSON());
});

test("both kinds pass schema validation and print their spellings", () => {
  const document = documentOf(DAY, EVENT, OCCURRENCE);
  document.check();
  expect(serializeProductMarkdown(document)).toContain("[[2026-11-30]]");
  expect(serializeProductMarkdown(document)).toContain("[Dentist](skriuw://event/dentist)");
});

describe("near misses", () => {
  test("an impossible date and a longer title stay note links", () => {
    expect(mentionsIn("[[2026-02-30]] [[2026-11-30 plan]]").map(({ kind }) => kind)).toEqual([
      "note",
      "note",
    ]);
  });

  test.each([
    "[Dentist](https://example.com)",
    "**[Dentist](skriuw://event/dentist)**",
    "`[Dentist](skriuw://event/dentist)`",
    "[Dentist](skriuw://event/a/b)",
    "```\n[Dentist](skriuw://event/dentist)\n```",
  ])("%j holds no mention", (markdown) => {
    expect(mentionsIn(markdown)).toEqual([]);
  });

  test("an event link is never opened as an external address", () => {
    expect(isOpenableExternalUrl("skriuw://event/dentist")).toBe(false);
  });
});

test.each([
  "# [[2026-11-30]]",
  "- [[2026-11-30]]",
  "> [[2026-11-30]]",
  "| A |\n| --- |\n| [[2026-11-30]] |",
])("%j holds a day", (markdown) => {
  expect(mentionsIn(markdown)).toEqual([DAY]);
});

test("the parse rule keeps kind and id, and refuses a malformed id", () => {
  const rule = productSchema.nodes.mention_ref?.spec.parseDOM?.[0];
  function attrsOf(kind: string, id: string) {
    const values: Record<string, string> = {
      "data-ref-kind": kind,
      "data-ref-id": id,
      "data-ref-label": "label",
    };
    return rule?.getAttrs?.({ getAttribute: (name: string) => values[name] ?? null } as never);
  }
  expect(attrsOf("day", "2026-11-30")).toEqual({ kind: "day", id: "2026-11-30", label: "label" });
  expect(attrsOf("event", "a@2026-11-30")).toMatchObject({ kind: "event", id: "a@2026-11-30" });
  expect(attrsOf("day", "2026-02-30")).toBe(false);
  expect(attrsOf("event", "a/b")).toBe(false);
  expect(attrsOf("later", "a")).toBe(false);
});

test("a day keeps its spelling when the stored label differs", () => {
  expect(serializeProductMarkdown(documentOf({ ...DAY, label: "Monday" }))).toContain(
    "[[2026-11-30]]",
  );
});

test("older client shape: an older editor keeps the node and writes a bracketed label", () => {
  const previousMention: NodeSpec = {
    inline: true,
    group: "inline",
    atom: true,
    attrs: { kind: {}, id: {}, label: { default: "" } },
  };
  const previous = new Schema({
    nodes: {
      doc: { content: "paragraph+" },
      paragraph: { content: "inline*" },
      text: { group: "inline" },
      mention_ref: previousMention,
    },
  });
  function previousMarkdown(attrs: Mention): string {
    return attrs.kind === "person" ? `$${attrs.label}` : `[[${attrs.label}]]`;
  }
  const json = {
    type: "doc",
    content: [
      { type: "paragraph", content: [DAY, EVENT].map((attrs) => ({ type: "mention_ref", attrs })) },
    ],
  };
  const document = previous.nodeFromJSON(json);
  document.check();
  expect(document.toJSON()).toEqual(json);
  expect([DAY, EVENT].map(previousMarkdown)).toEqual(["[[2026-11-30]]", "[[Dentist]]"]);
});
