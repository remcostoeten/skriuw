import assert from "node:assert/strict";
import { type Node as ProseMirrorNode, Schema } from "prosemirror-model";
import { test } from "vitest";
import {
  parseProductMarkdown,
  productSchema,
  serializeProductMarkdown,
} from "@/features/editor/schema";
import {
  isReadableDocument,
  parseStoredDocument,
  storedDocumentJson,
} from "@/features/editor/schema/stored-document";
import {
  encodeStoredDocument,
  UnreadableDocumentError,
} from "@skriuw/renderer-core/store/stored-document";

const releasedSchema = new Schema({
  nodes: productSchema.spec.nodes
    .remove("callout")
    .remove("footnote_ref")
    .remove("footnote_def")
    .remove("block_embed"),
  marks: productSchema.spec.marks,
});

function savedByReleasedBuild(document: ProseMirrorNode) {
  const opened = releasedSchema.nodeFromJSON(storedDocumentJson(document));
  opened.check();
  return opened.toJSON();
}

function assertSurvivesReleasedBuild(document: ProseMirrorNode): void {
  const reopened = parseStoredDocument(savedByReleasedBuild(document));
  assert.deepEqual(reopened.toJSON(), document.toJSON());
  assert.equal(serializeProductMarkdown(reopened), serializeProductMarkdown(document));
}

test("callouts, footnotes and embeds survive a save by the released build", () => {
  for (const markdown of [
    "> [!note]",
    "> [!warning] Mind the **gap**\n> Body",
    "> [!tip]- Folded\n>\n> - one\n> - two",
    "A claim[^1] and two[^2] [^3].\n\n[^1]: One paragraph\n\n[^2]: First\n\n    Second\n\n[^3]: Three",
    "![[Roadmap#^a1b2c3]]",
    "> [!note] Holds an embed\n>\n> ![[Roadmap#^a1b2c3]]",
    "[^a]: ![[Roadmap#^a1b2c3]]",
  ]) {
    assertSurvivesReleasedBuild(parseProductMarkdown(markdown));
  }
});

test("Markdown written by the released build reads back as the same note", () => {
  for (const markdown of [
    "> [!warning] Mind the gap\n> Body",
    "A claim[^1]\n\n[^1]: One paragraph",
    "![[Roadmap#^a1b2c3]]",
  ]) {
    const document = parseProductMarkdown(markdown);
    const released = releasedSchema.nodeFromJSON(storedDocumentJson(document));
    const reread = parseProductMarkdown(serializeProductMarkdown(released));
    const reopened = parseStoredDocument(reread.toJSON());
    assert.equal(serializeProductMarkdown(reopened), serializeProductMarkdown(document), markdown);
  }
});

test("a definition that opens with a list and a reference inside a link keep their shape", () => {
  const link = productSchema.marks.link!.create({ href: "https://skriuw.com", title: "Site" });
  const paragraph = productSchema.node("paragraph", null, [productSchema.text("item")]);
  assertSurvivesReleasedBuild(
    productSchema.node("doc", null, [
      productSchema.node("paragraph", null, [
        productSchema.text("see ", [link]),
        productSchema.node("footnote_ref", { label: "1" }, undefined, [link]),
        productSchema.node("footnote_ref", { label: "2" }),
        productSchema.node("footnote_ref", { label: "3" }),
      ]),
      productSchema.node("footnote_def", { label: "1" }, [
        productSchema.node("bullet_list", null, [
          productSchema.node("list_item", null, [paragraph]),
        ]),
      ]),
    ]),
  );
});

test("an embed keeps the id of the note it points at", () => {
  assertSurvivesReleasedBuild(
    productSchema.node("doc", null, [
      productSchema.node("block_embed", { target: "Roadmap", anchor: "a1b2c3", noteId: "note-1" }),
    ]),
  );
});

test("literal marker text is never turned into a new node", () => {
  for (const markdown of [
    "> \\[!note] literal",
    "\\[^0-9] stays literal",
    "- ![[Roadmap#^a1b2c3]]",
  ]) {
    const document = parseProductMarkdown(markdown);
    const stored = storedDocumentJson(document);
    assert.deepEqual(parseStoredDocument(stored).toJSON(), document.toJSON(), markdown);
  }
  const literal = productSchema.node("doc", null, [
    productSchema.node("paragraph", null, [productSchema.text("use [^0-9] here")]),
  ]);
  assert.deepEqual(parseStoredDocument(literal.toJSON()).toJSON(), literal.toJSON());
});

test("encoding leaves a document without new nodes, or already stored, untouched", () => {
  const plain = parseProductMarkdown("# Title\n\n> quote").toJSON();
  assert.equal(encodeStoredDocument(plain), plain);

  const stored = storedDocumentJson(parseProductMarkdown("> [!note] Title"));
  assert.equal(encodeStoredDocument(stored), stored);
});

test("a node, attribute or mark from a newer build makes the document unreadable", () => {
  const paragraph = { type: "paragraph", content: [{ type: "text", text: "kept" }] };
  for (const content of [
    [paragraph, { type: "timeline" }],
    [{ ...paragraph, attrs: { textAlign: "left", indent: 2 } }],
    [{ type: "paragraph", content: [{ type: "text", text: "a", marks: [{ type: "glow" }] }] }],
    [{ ...paragraph, id: "block-1" }],
  ]) {
    const documentJson = { type: "doc", content };
    assert.equal(isReadableDocument(documentJson), false, JSON.stringify(documentJson));
    assert.throws(() => parseStoredDocument(documentJson), UnreadableDocumentError);
  }
});

test("the placeholder of a locked note stays readable", () => {
  assert.equal(isReadableDocument({ type: "doc", content: [] }), true);
});
