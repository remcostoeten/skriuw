import type {
  NotePropertyField,
  WorkspaceOperation,
} from "@skriuw/renderer-core/contracts/workspace";
import {
  countWords,
  serializeProductMarkdown,
  parseStoredDocument,
} from "@/features/editor/schema";
import { isNodeLocked, isNoteSealed } from "@/features/lock/lock";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import type { EntityKind } from "../entities/manager-model";
import { projectReferencingNotes } from "../references/panel-model";

type JsonNode = {
  type?: unknown;
  attrs?: Record<string, unknown>;
  content?: unknown;
};

function isJsonNode(value: unknown): value is JsonNode {
  return typeof value === "object" && value !== null;
}

function matchesEntity(node: JsonNode, kind: EntityKind, sourceId: string): boolean {
  if (node.attrs?.id !== sourceId) {
    return false;
  }
  if (kind === "tag") {
    return node.type === "tag_ref";
  }
  return node.type === "mention_ref" && node.attrs?.kind === "person";
}

function rewriteNode(
  value: unknown,
  kind: EntityKind,
  sourceId: string,
  targetId: string,
  targetName: string,
): { node: unknown; changed: boolean } {
  if (!isJsonNode(value)) {
    return { node: value, changed: false };
  }
  let changed = false;
  let attrs = value.attrs;
  if (matchesEntity(value, kind, sourceId)) {
    attrs = { ...attrs, id: targetId, label: targetName };
    changed = true;
  }
  let content = value.content;
  if (Array.isArray(value.content)) {
    const rewritten = value.content.map((child) =>
      rewriteNode(child, kind, sourceId, targetId, targetName),
    );
    if (rewritten.some((entry) => entry.changed)) {
      changed = true;
      content = rewritten.map((entry) => entry.node);
    }
  }
  if (!changed) {
    return { node: value, changed: false };
  }
  return { node: { ...value, attrs, content }, changed: true };
}

/**
 * Builds the document saves that re-point every reference to `sourceId` at
 * `targetId`, so an entity can be merged without leaving dangling tokens. The
 * caller pairs these with a delete of the now-orphaned source entity.
 */
function swapId(ids: readonly string[], sourceId: string, targetId: string): string[] {
  return [...new Set(ids.map((id) => (id === sourceId ? targetId : id)))];
}

/**
 * Storage refuses to delete a person a property or template still names, so a
 * merge has to move those values to the target first.
 */
function personPropertyRewrites(
  state: RendererState,
  sourceId: string,
  targetId: string,
  at: number,
): WorkspaceOperation[] {
  function moved<Field extends NotePropertyField>(field: Field): Field | null {
    const { value } = field;
    if (value.type !== "person" || !value.value.includes(sourceId)) return null;
    return { ...field, value: { ...value, value: swapId(value.value, sourceId, targetId) } };
  }
  const operations: WorkspaceOperation[] = [];
  for (const properties of state.propertiesByNoteId.values()) {
    for (const property of properties) {
      const next = moved(property);
      if (next) operations.push({ type: "set_note_property", property: next, at });
    }
  }
  for (const template of state.propertyTemplates) {
    if (!template.properties.some((field) => moved(field))) continue;
    const properties = template.properties.map((field) => moved(field) ?? field);
    operations.push({
      type: "set_note_property_template",
      template: { ...template, properties },
    });
  }
  return operations;
}

/** Locked notes drop out of the backlink index, so their opened bodies are always checked. */
function candidateNoteIds(state: RendererState, kind: EntityKind, sourceId: string): Set<string> {
  const ids = new Set(projectReferencingNotes(state, kind, sourceId).map((entry) => entry.noteId));
  for (const noteId of state.documents.keys()) {
    if (isNodeLocked(state, noteId) && !isNoteSealed(state, noteId)) ids.add(noteId);
  }
  return ids;
}

export function buildMergeSaveDocuments(
  state: RendererState,
  kind: EntityKind,
  sourceId: string,
  targetId: string,
): WorkspaceOperation[] {
  const target = kind === "tag" ? state.tags.get(targetId) : state.people.get(targetId);
  if (!target || sourceId === targetId) {
    return [];
  }
  const operations: WorkspaceOperation[] = [];
  const at = Date.now();
  for (const noteId of candidateNoteIds(state, kind, sourceId)) {
    const record = state.documents.get(noteId);
    if (!record) {
      continue;
    }
    const { node, changed } = rewriteNode(
      record.documentJson,
      kind,
      sourceId,
      targetId,
      target.name,
    );
    if (!changed) {
      continue;
    }
    const document = parseStoredDocument(node);
    operations.push({
      type: "save_document",
      noteId,
      documentJson: node,
      markdown: serializeProductMarkdown(document),
      wordCount: countWords(document),
      expectedRevision: record.revision,
      at,
    });
  }
  if (kind === "person") {
    operations.push(...personPropertyRewrites(state, sourceId, targetId, at));
  }
  const field = kind === "tag" ? "tagIds" : "assigneeIds";
  for (const task of state.tasks.values()) {
    if (!task[field].includes(sourceId)) {
      continue;
    }
    operations.push({
      type: "update_task",
      task: { ...task, [field]: swapId(task[field], sourceId, targetId), updatedAt: at },
      document: null,
    });
  }
  return operations;
}
