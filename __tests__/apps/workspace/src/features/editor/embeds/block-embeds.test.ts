import assert from "node:assert/strict";
import { EditorState, TextSelection } from "prosemirror-state";
import { test } from "vitest";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { anchoredBlock } from "@/features/editor/embeds/anchored-block";
import { anchorBlock } from "@/features/editor/embeds/copy";
import { resolveBlockEmbed } from "@/features/editor/embeds/resolve";
import { deriveTitle } from "@/features/editor/note-title";
import {
  parseProductMarkdown,
  productSchema,
  serializeProductMarkdown,
} from "@/features/editor/schema";
import { referenceSafeMarkdown } from "@/features/transfer/export/entries";

const reference = { target: "Roadmap", anchor: "a1b2c3", noteId: null };

function blockTypes(markdown: string): string[] {
  const names: string[] = [];
  parseProductMarkdown(markdown).forEach((node) => names.push(node.type.name));
  return names;
}

function found(markdown: string, anchor = "a1b2c3") {
  return anchoredBlock(parseProductMarkdown(markdown).toJSON(), anchor, true)?.block;
}

function state(options: { markdown?: string; title?: string; lockedAt?: number | null } = {}) {
  const documentJson = parseProductMarkdown(options.markdown ?? "Ship it ^a1b2c3").toJSON();
  const node = {
    id: "note-1",
    kind: "note",
    title: options.title ?? "Roadmap",
    parentId: null,
    lockedAt: options.lockedAt ?? null,
  };
  return {
    nodes: new Map([["note-1", node]]),
    sourceNodes: new Map([["note-1", node]]),
    documents: new Map([["note-1", { noteId: "note-1", documentJson }]]),
  } as unknown as RendererState;
}

test("an embed line round-trips as its own block", () => {
  const markdown = "Intro\n\n![[Roadmap#^a1b2c3]]\n\nOutro";
  assert.deepEqual(blockTypes(markdown), ["paragraph", "block_embed", "paragraph"]);
  assert.equal(serializeProductMarkdown(parseProductMarkdown(markdown)), markdown);
});

test("an embed inside a quote is a block, one in a sentence or list line is text", () => {
  const quoted = parseProductMarkdown("> ![[Roadmap#^a1b2c3]]");
  assert.equal(quoted.firstChild?.firstChild?.type.name, "block_embed");
  assert.deepEqual(blockTypes("see ![[Roadmap#^a1b2c3]]"), ["paragraph"]);
  assert.deepEqual(blockTypes("- ![[Roadmap#^a1b2c3]]"), ["bullet_list"]);
});

test("block ids survive a round trip and stay out of the title", () => {
  for (const markdown of ["# Plan ^a1b2c3", "Ship it ^a1b2c3", "```\ncode\n```\n\n^a1b2c3"]) {
    assert.equal(serializeProductMarkdown(parseProductMarkdown(markdown)), markdown);
  }
  assert.equal(deriveTitle(parseProductMarkdown("# Plan ^a1b2c3")), "Plan");
});

test("an id finds its paragraph, its list item or the block before a lone marker", () => {
  assert.equal(found("Ship it ^a1b2c3")?.content?.[0]?.text, "Ship it");
  const item = found("- one\n- two ^a1b2c3");
  assert.equal(item?.type, "bullet_list");
  assert.equal(item?.content?.length, 1);
  assert.equal(found("```\ncode\n```\n\n^a1b2c3")?.type, "code_block");
  assert.equal(found("Ship it"), undefined);
});

test("an embed resolves by title and follows a remembered note through a rename", () => {
  assert.equal(resolveBlockEmbed(state(), reference, true).status, "ready");
  const renamed = state({ title: "Plans" });
  assert.equal(resolveBlockEmbed(renamed, reference, true).status, "missing-note");
  const remembered = { ...reference, noteId: "note-1" };
  assert.equal(resolveBlockEmbed(renamed, remembered, true).status, "ready");
});

test("an unread document is pending until a scan is allowed", () => {
  const current = state();
  assert.equal(resolveBlockEmbed(current, reference, false).status, "pending");
  assert.equal(resolveBlockEmbed(current, reference, true).status, "ready");
  assert.equal(resolveBlockEmbed(current, reference, false).status, "ready");
});

test("a locked note never gives up its block", () => {
  const resolution = resolveBlockEmbed(state({ lockedAt: 1 }), reference, true);
  assert.equal(resolution.status, "locked");
  assert.equal("block" in resolution, false);
});

test("a missing block says so", () => {
  const resolution = resolveBlockEmbed(state({ markdown: "Ship it" }), reference, true);
  assert.equal(resolution.status, "missing-block");
});

function caretAtEnd(markdown: string): EditorState {
  const doc = parseProductMarkdown(markdown);
  const initial = EditorState.create({ doc });
  return initial.apply(initial.tr.setSelection(TextSelection.atEnd(doc)));
}

test("naming a block appends one id and reuses it", () => {
  const start = caretAtEnd("Ship it");
  const change = anchorBlock(start, null);
  assert.ok(change?.transaction);
  const named = start.apply(change.transaction);
  assert.equal(named.doc.textContent, `Ship it ^${change.anchor}`);
  assert.deepEqual(anchorBlock(named, null), { anchor: change.anchor, transaction: null });
});

test("a code block is named by a line after it", () => {
  const start = caretAtEnd("```\ncode\n```");
  const change = anchorBlock(start, null);
  assert.ok(change?.transaction);
  const named = start.apply(change.transaction);
  assert.equal(named.doc.childCount, 2);
  assert.equal(named.doc.lastChild?.textContent, `^${change.anchor}`);
});

test("export writes the current title of a remembered note", () => {
  const documentJson = {
    type: "doc",
    content: [
      { type: "block_embed", attrs: { target: "Roadmap", anchor: "a1b2c3", noteId: "note-1" } },
    ],
  };
  const markdown = referenceSafeMarkdown(documentJson, "", state({ title: "Plans" }).nodes);
  assert.equal(markdown, "![[Plans#^a1b2c3]]");
});

test("an id replaces the blank line break a slash command leaves behind", () => {
  const paragraph = productSchema.node("paragraph", null, [
    productSchema.text("Ship it"),
    productSchema.node("hard_break"),
  ]);
  const doc = productSchema.node("doc", null, [paragraph]);
  const initial = EditorState.create({ doc });
  const start = initial.apply(initial.tr.setSelection(TextSelection.atEnd(doc)));
  const change = anchorBlock(start, null);
  assert.ok(change?.transaction);
  assert.equal(start.apply(change.transaction).doc.textContent, `Ship it ^${change.anchor}`);
});
