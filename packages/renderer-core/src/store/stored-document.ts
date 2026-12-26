import { blockEmbedSyntax, parseBlockEmbedSyntax } from "../references/block-anchors";
import type { DocumentRecord } from "./types";

type StoredValue =
  | string
  | number
  | boolean
  | null
  | readonly StoredValue[]
  | { readonly [name: string]: StoredValue };

type StoredAttrs = { readonly [name: string]: StoredValue };

export type StoredMark = {
  type: string;
  attrs?: StoredAttrs;
};

export type StoredNode = {
  type: string;
  attrs?: StoredAttrs;
  content?: readonly StoredNode[];
  marks?: readonly StoredMark[];
  text?: string;
};

// Workaround: released builds show a note with an unknown node as empty, but keep link marks.
const CALLOUT_TITLE = "skriuw:callout";
const REFERENCE_TITLE = "skriuw:footnote";
const DEFINITION_TITLE = "skriuw:footnote-def";
const DEFINITION_BLOCK_TITLE = "skriuw:footnote-def-block";
const DEFINITION_LEAD_TITLE = "skriuw:footnote-def-lead";
const EMBED_TITLE = "skriuw:embed";

const PLAIN_HREF = "#skriuw";
const NOTE_HREF = "#note-";

// `[!kind]` with its optional fold sign.
const CALLOUT_MARKER = /^\[!([A-Za-z][\w-]{0,39})\]([+-]?)$/;
// `[^label]` references, which an older build may have joined into one text node.
const REFERENCE_RUN = /^(?:\[\^[^\s\][]{1,64}\])+$/;
const REFERENCE_LABEL = /\[\^([^\s\][]{1,64})\]/g;
// `[^label]:` at the start of a footnote definition.
const DEFINITION_MARKER = /^\[\^([^\s\][]{1,64})\]:$/;

const PARAGRAPH_LED = new Set(["list_item", "check_item", "toggle_item", "callout"]);

export class UnreadableDocumentError extends Error {
  constructor() {
    super("This note needs a newer version of Skriuw, so it was not changed.");
    this.name = "UnreadableDocumentError";
  }
}

/**
 * @name isStoredNode
 * @description Whether a stored value has the outline of a document node.
 *
 * @example
 * if (isStoredNode(record.documentJson)) walk(record.documentJson);
 */
export function isStoredNode(value: DocumentRecord["documentJson"]): value is StoredNode {
  return (
    value instanceof Object &&
    !Array.isArray(value) &&
    "type" in value &&
    String(value.type) === value.type
  );
}

function linkOf(node: StoredNode | undefined): StoredMark | undefined {
  return node?.type === "text" ? node.marks?.find((mark) => mark.type === "link") : undefined;
}

function markerTitle(node: StoredNode | undefined): string {
  return String(linkOf(node)?.attrs?.title ?? "");
}

function marked(text: string, href: string, title: string): StoredNode {
  return { type: "text", text, marks: [{ type: "link", attrs: { href, title } }] };
}

function joinText(nodes: readonly StoredNode[]): StoredNode[] {
  const joined: StoredNode[] = [];
  for (const node of nodes) {
    const previous = joined.at(-1);
    if (
      previous?.type === "text" &&
      node.type === "text" &&
      JSON.stringify(previous.marks ?? []) === JSON.stringify(node.marks ?? [])
    ) {
      joined[joined.length - 1] = { ...previous, text: `${previous.text}${node.text}` };
    } else {
      joined.push(node);
    }
  }
  return joined;
}

function withContent(node: StoredNode, content: readonly StoredNode[]): StoredNode {
  const { content: _, ...bare } = node;
  return content.length === 0 ? bare : { ...bare, content };
}

function prefixed(paragraph: StoredNode, marker: StoredNode): StoredNode {
  const content = paragraph.content ?? [];
  if (content.length === 0) return withContent(paragraph, [marker]);
  return withContent(paragraph, joinText([marker, { type: "text", text: " " }, ...content]));
}

function unprefixed(paragraph: StoredNode): StoredNode {
  const [, next, ...rest] = paragraph.content ?? [];
  if (!next) return withContent(paragraph, []);
  if (next.type !== "text" || !next.text?.startsWith(" ")) {
    return withContent(paragraph, [next, ...rest]);
  }
  const text = next.text.slice(1);
  return withContent(paragraph, text ? [{ ...next, text }, ...rest] : rest);
}

function encodeCallout(node: StoredNode): StoredNode {
  const [title, ...body] = node.content ?? [];
  if (!title) return node;
  const kind = String(node.attrs?.kind ?? "note");
  const fold = String(node.attrs?.fold ?? "");
  const marker = marked(`[!${kind}]${fold}`, PLAIN_HREF, CALLOUT_TITLE);
  return { type: "blockquote", content: [prefixed(title, marker), ...body] };
}

function encodeDefinition(node: StoredNode): StoredNode {
  const content = node.content ?? [];
  const [first, ...rest] = content;
  const text = `[^${String(node.attrs?.label ?? "1")}]:`;
  if (first?.type !== "paragraph") {
    const lead = { type: "paragraph", content: [marked(text, PLAIN_HREF, DEFINITION_LEAD_TITLE)] };
    return { type: "blockquote", content: [lead, ...content] };
  }
  if (rest.length === 0) return prefixed(first, marked(text, PLAIN_HREF, DEFINITION_TITLE));
  const opening = prefixed(first, marked(text, PLAIN_HREF, DEFINITION_BLOCK_TITLE));
  return { type: "blockquote", content: [opening, ...rest] };
}

function encodeReference(node: StoredNode): StoredNode {
  const marks = node.marks ?? [];
  const outer = marks.find((mark) => mark.type === "link");
  const outerTitle = outer?.attrs?.title;
  const title = outerTitle ? `${REFERENCE_TITLE} ${String(outerTitle)}` : REFERENCE_TITLE;
  const link = { type: "link", attrs: { href: String(outer?.attrs?.href ?? PLAIN_HREF), title } };
  return {
    type: "text",
    text: `[^${String(node.attrs?.label ?? "1")}]`,
    marks: [link, ...marks.filter((mark) => mark.type !== "link")],
  };
}

function encodeEmbed(node: StoredNode): StoredNode {
  const noteId = node.attrs?.noteId;
  const href = noteId ? `${NOTE_HREF}${encodeURIComponent(String(noteId))}` : PLAIN_HREF;
  const syntax = blockEmbedSyntax(
    String(node.attrs?.target ?? ""),
    String(node.attrs?.anchor ?? ""),
  );
  return { type: "paragraph", content: [marked(syntax, href, EMBED_TITLE)] };
}

function encodeOne(node: StoredNode): StoredNode {
  if (node.type === "callout") return encodeCallout(node);
  if (node.type === "footnote_def") return encodeDefinition(node);
  if (node.type === "footnote_ref") return encodeReference(node);
  return node.type === "block_embed" ? encodeEmbed(node) : node;
}

function encodeNode(node: StoredNode): StoredNode {
  const content: readonly StoredNode[] = Array.isArray(node.content) ? node.content : [];
  let changed = false;
  const next = content.map((child) => {
    if (!isStoredNode(child)) return child;
    const encoded = encodeOne(encodeNode(child));
    changed ||= encoded !== child;
    return encoded;
  });
  return changed ? { ...node, content: joinText(next) } : node;
}

/**
 * @name isStoredFootnoteReference
 * @description Whether a stored text node is the older-build form of a footnote
 * reference, which titles leave out like the reference node itself.
 *
 * @example
 * if (isStoredFootnoteReference(node)) return "";
 */
export function isStoredFootnoteReference(node: DocumentRecord["documentJson"]): boolean {
  if (!isStoredNode(node)) return false;
  const title = markerTitle(node);
  return (
    (title === REFERENCE_TITLE || title.startsWith(`${REFERENCE_TITLE} `)) &&
    REFERENCE_RUN.test(node.text ?? "")
  );
}

function decodeReferences(node: StoredNode): readonly StoredNode[] {
  if (!isStoredFootnoteReference(node)) return [node];
  const link = linkOf(node);
  const outerTitle = markerTitle(node).slice(REFERENCE_TITLE.length + 1) || null;
  const href = String(link?.attrs?.href ?? PLAIN_HREF);
  const marks = (node.marks ?? []).filter((mark) => mark.type !== "link");
  if (href !== PLAIN_HREF || outerTitle !== null) {
    marks.unshift({ type: "link", attrs: { href, title: outerTitle } });
  }
  return [...(node.text ?? "").matchAll(REFERENCE_LABEL)].map((match) => {
    const reference: StoredNode = { type: "footnote_ref", attrs: { label: match[1] ?? "1" } };
    if (marks.length > 0) reference.marks = marks;
    return reference;
  });
}

function definition(marker: StoredNode | undefined, content: readonly StoredNode[]) {
  const label = DEFINITION_MARKER.exec(marker?.text ?? "")?.[1];
  return label ? { type: "footnote_def", attrs: { label }, content } : null;
}

function decodeQuote(node: StoredNode): StoredNode {
  const [first, ...rest] = node.content ?? [];
  if (first?.type !== "paragraph") return node;
  const marker = first.content?.[0];
  const title = markerTitle(marker);
  if (title === CALLOUT_TITLE) {
    const match = CALLOUT_MARKER.exec(marker?.text ?? "");
    if (!match) return node;
    const attrs = { kind: match[1] ?? "note", fold: match[2] ?? "" };
    return { type: "callout", attrs, content: [unprefixed(first), ...rest] };
  }
  if (title === DEFINITION_BLOCK_TITLE) {
    return definition(marker, [unprefixed(first), ...rest]) ?? node;
  }
  if (title !== DEFINITION_LEAD_TITLE) return node;
  const lead = unprefixed(first);
  return definition(marker, lead.content || rest.length === 0 ? [lead, ...rest] : rest) ?? node;
}

function decodeParagraph(node: StoredNode): StoredNode {
  const content = node.content ?? [];
  const marker = content[0];
  const title = markerTitle(marker);
  if (title === DEFINITION_TITLE || title === DEFINITION_BLOCK_TITLE) {
    return definition(marker, [unprefixed(node)]) ?? node;
  }
  if (title !== EMBED_TITLE || content.length !== 1) return node;
  const reference = parseBlockEmbedSyntax(marker?.text ?? "");
  if (!reference) return node;
  const href = String(linkOf(marker)?.attrs?.href ?? "");
  const noteId = href.startsWith(NOTE_HREF)
    ? decodeURIComponent(href.slice(NOTE_HREF.length))
    : null;
  return { type: "block_embed", attrs: { ...reference, noteId } };
}

function decodeBlock(node: StoredNode): StoredNode {
  if (node.type === "blockquote") return decodeQuote(node);
  return node.type === "paragraph" ? decodeParagraph(node) : node;
}

function decodeNode(node: StoredNode): StoredNode {
  const content: readonly StoredNode[] = Array.isArray(node.content) ? node.content : [];
  let changed = false;
  const next = content.flatMap((child, index): readonly StoredNode[] => {
    if (!isStoredNode(child)) return [child];
    if (child.type === "text") {
      const references = decodeReferences(child);
      changed ||= references[0] !== child;
      return references;
    }
    const paragraphOnly = index === 0 && PARAGRAPH_LED.has(node.type);
    const decoded = decodeNode(paragraphOnly ? child : decodeBlock(child));
    changed ||= decoded !== child;
    return [decoded];
  });
  return changed ? { ...node, content: next } : node;
}

/**
 * @name encodeStoredDocument
 * @description Writes callouts, footnotes and block embeds as quotes,
 * paragraphs and links, so a build without those nodes still opens the note and
 * saves it back without loss. Returns the input itself when nothing changes.
 *
 * @example
 * const documentJson = encodeStoredDocument(document.toJSON());
 */
export function encodeStoredDocument(
  documentJson: DocumentRecord["documentJson"],
): DocumentRecord["documentJson"] {
  return isStoredNode(documentJson) ? encodeNode(documentJson) : documentJson;
}

/**
 * @name decodeStoredDocument
 * @description Reads the stored form back into the editor's nodes. Returns the
 * input itself when nothing changes.
 *
 * @example
 * productSchema.nodeFromJSON(decodeStoredDocument(record.documentJson));
 */
export function decodeStoredDocument(
  documentJson: DocumentRecord["documentJson"],
): DocumentRecord["documentJson"] {
  return isStoredNode(documentJson) ? decodeNode(documentJson) : documentJson;
}
