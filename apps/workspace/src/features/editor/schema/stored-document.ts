import {
  decodeStoredDocument,
  encodeStoredDocument,
  isStoredNode,
  type StoredMark,
  type StoredNode,
} from "@skriuw/renderer-core/store/stored-document";
import type { DocumentRecord } from "@skriuw/renderer-core/store/types";
import type { AttributeSpec, Node as ProseMirrorNode } from "prosemirror-model";
import { productSchema } from "./product-schema";

const NODE_KEYS = new Set(["type", "attrs", "content", "marks", "text"]);
const MARK_KEYS = new Set(["type", "attrs"]);

const readability = new WeakMap<object, boolean>();

export class UnreadableDocumentError extends Error {
  constructor() {
    super("This note needs a newer version of Skriuw, so it was not changed.");
    this.name = "UnreadableDocumentError";
  }
}

function readsAttributes(
  specs: Readonly<Record<string, AttributeSpec>> | undefined,
  attrs: StoredNode["attrs"],
): boolean {
  const given = Object.keys(attrs ?? {});
  return (
    given.every((name) => specs !== undefined && Object.hasOwn(specs, name)) &&
    Object.entries(specs ?? {}).every(([name, spec]) => "default" in spec || given.includes(name))
  );
}

function readsMark(mark: StoredMark): boolean {
  const type = productSchema.marks[mark.type];
  return (
    type !== undefined &&
    Object.keys(mark).every((key) => MARK_KEYS.has(key)) &&
    readsAttributes(type.spec.attrs, mark.attrs)
  );
}

function readsNode(value: DocumentRecord["documentJson"]): boolean {
  if (!isStoredNode(value)) return false;
  const type = productSchema.nodes[value.type];
  if (!type || !Object.keys(value).every((key) => NODE_KEYS.has(key))) return false;
  if (type.isText !== Boolean(value.text)) return false;
  const marks = value.marks ?? [];
  const content = value.content ?? [];
  if (!Array.isArray(marks) || !Array.isArray(content)) return false;
  if (type.isLeaf && content.length > 0) return false;
  return (
    readsAttributes(type.spec.attrs, value.attrs) &&
    marks.every(readsMark) &&
    content.every(readsNode)
  );
}

/**
 * @name isReadableDocument
 * @description Whether this build knows every node, mark and attribute of a
 * stored document. Anything else would be lost on the next save, so such a note
 * is read-only. Answered once per document object.
 *
 * @example
 * if (!isReadableDocument(record.documentJson)) showReadOnly();
 */
export function isReadableDocument(documentJson: DocumentRecord["documentJson"]): boolean {
  if (!(documentJson instanceof Object)) return false;
  let readable = readability.get(documentJson);
  if (readable === undefined) {
    readable = isStoredNode(documentJson) && documentJson.type === "doc" && readsNode(documentJson);
    readability.set(documentJson, readable);
  }
  return readable;
}

/**
 * @name parseStoredDocument
 * @description The editor document of a stored note. Throws instead of
 * returning a partial document.
 *
 * @example
 * const document = parseStoredDocument(record.documentJson);
 */
export function parseStoredDocument(documentJson: DocumentRecord["documentJson"]): ProseMirrorNode {
  if (!isReadableDocument(documentJson)) throw new UnreadableDocumentError();
  return productSchema.nodeFromJSON(decodeStoredDocument(documentJson));
}

/**
 * @name storedDocumentJson
 * @description The JSON to persist for an editor document.
 *
 * @example
 * const documentJson = storedDocumentJson(view.state.doc);
 */
export function storedDocumentJson(document: ProseMirrorNode): DocumentRecord["documentJson"] {
  return encodeStoredDocument(document.toJSON());
}
