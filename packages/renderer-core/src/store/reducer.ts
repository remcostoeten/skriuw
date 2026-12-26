import type {
  WorkspaceImage,
  WorkspaceNode,
  WorkspaceOperation,
  WorkspaceTask,
} from "../contracts/workspace";
import { DATABASE_VIEWS_KEY, withDatabaseView } from "../database/config";
import { JOURNAL_ROOT_ID } from "../journal/constants";
import {
  removeNoteProperty,
  reorderNoteProperties,
  upsertNoteProperty,
} from "../properties/operations";
import {
  deletePropertyTemplate,
  reorderPropertyTemplates,
  upsertPropertyTemplate,
} from "../properties/templates";
import { isPropertyValidationError } from "../properties/value";
import { extractReferences } from "../references/extract";
import {
  type ReferenceProjection,
  buildReferenceProjection,
  removeSourceNotes,
  removeTarget,
  updateNoteReferences,
} from "../references/projection";
import { type NoteReferences, type ReferenceOperation, referenceKey } from "../references/types";
import { opensNotesInTabs } from "../settings/open-notes-in-tabs";
import { calendarReferencesAfter, derive, referenceState } from "./derived-state";
import { hasLosslessMarkdown, touchedNote, withSavedDocument } from "./document-records";
import { reduceOperation } from "./operations";
import { syncPanes } from "./panes";
import { isVirtualRow, visibleRows } from "./tree-view";
import type { DocumentRecord, RendererState } from "./types";

/**
 * Mirrors the backend's purge, which clears the source link of every task whose
 * note is gone instead of deleting the task. Without this the renderer keeps a
 * link the backend has already nulled, and the next toggle of that task is
 * rejected as an illegal source change.
 */
function detachTasksForNotes(
  tasks: ReadonlyMap<string, WorkspaceTask>,
  sourceNodes: ReadonlyMap<string, WorkspaceNode>,
  at: number,
): ReadonlyMap<string, WorkspaceTask> {
  const orphaned = [...tasks.values()].filter(
    (task) => task.source !== null && !sourceNodes.has(task.source.noteId),
  );
  if (orphaned.length === 0) {
    return tasks;
  }
  const next = new Map(tasks);
  for (const task of orphaned) {
    next.set(task.id, { ...task, source: null, detachedAt: at, updatedAt: at });
  }
  return next;
}

function unlinkFromTasks(
  tasks: ReadonlyMap<string, WorkspaceTask>,
  field: "tagIds" | "assigneeIds",
  id: string,
): ReadonlyMap<string, WorkspaceTask> {
  const linked = [...tasks.values()].filter((task) => task[field].includes(id));
  if (linked.length === 0) {
    return tasks;
  }
  const next = new Map(tasks);
  for (const task of linked) {
    next.set(task.id, { ...task, [field]: task[field].filter((entry) => entry !== id) });
  }
  return next;
}

export function nodeRows(state: RendererState): readonly string[] {
  return state.visibleIds.filter((id) => !isVirtualRow(id));
}

export function without(ids: ReadonlySet<string>, removed: string): ReadonlySet<string> {
  return new Set([...ids].filter((id) => id !== removed));
}

const REPLICATED_SETTING_KEYS = ["mathMacros", DATABASE_VIEWS_KEY] as const;

export function reduceState(current: RendererState, operation: WorkspaceOperation): RendererState {
  if (operation.type === "create_task") {
    if (current.tasks.has(operation.task.id)) return current;
    const tasks = new Map(current.tasks);
    tasks.set(operation.task.id, operation.task);
    return { ...current, tasks };
  }
  if (operation.type === "promote_checklist_task") {
    const next = withSavedDocument(current, operation.document, operation.task.updatedAt);
    if (current.tasks.has(operation.task.id)) return next;
    const tasks = new Map(next.tasks);
    tasks.set(operation.task.id, operation.task);
    return { ...next, tasks };
  }
  if (operation.type === "update_task") {
    const stored = current.tasks.get(operation.task.id);
    if (!stored) return current;
    const next = withSavedDocument(current, operation.document, operation.task.updatedAt);
    const tasks = new Map(next.tasks);
    const task =
      operation.task.reminder == null && stored.reminder
        ? { ...operation.task, reminder: stored.reminder }
        : operation.task;
    tasks.set(operation.task.id, task);
    return { ...next, tasks };
  }
  if (operation.type === "delete_task") {
    if (!current.tasks.has(operation.id)) return current;
    const next = withSavedDocument(current, operation.document, operation.at);
    const tasks = new Map(next.tasks);
    tasks.delete(operation.id);
    return { ...next, tasks };
  }
  if (operation.type === "detach_task") {
    const task = current.tasks.get(operation.id);
    if (!task) return current;
    const next = withSavedDocument(current, operation.document, operation.at);
    const tasks = new Map(next.tasks);
    tasks.set(operation.id, {
      ...task,
      source: null,
      detachedAt: operation.at,
      updatedAt: operation.at,
    });
    return { ...next, tasks };
  }
  if (operation.type === "create_annotation") {
    if (current.annotations.has(operation.annotation.id)) return current;
    const annotations = new Map(current.annotations);
    annotations.set(operation.annotation.id, operation.annotation);
    return { ...current, annotations };
  }
  if (operation.type === "add_annotation_comment") {
    const annotation = current.annotations.get(operation.annotationId);
    if (!annotation) return current;
    const annotations = new Map(current.annotations);
    annotations.set(annotation.id, {
      ...annotation,
      comments: [...annotation.comments, operation.comment],
    });
    return { ...current, annotations };
  }
  if (operation.type === "update_annotation_comment") {
    const annotation = current.annotations.get(operation.annotationId);
    if (!annotation?.comments.some((comment) => comment.id === operation.commentId)) {
      return current;
    }
    const annotations = new Map(current.annotations);
    annotations.set(annotation.id, {
      ...annotation,
      comments: annotation.comments.map((comment) =>
        comment.id === operation.commentId
          ? { ...comment, bodyMarkdown: operation.bodyMarkdown, updatedAt: operation.updatedAt }
          : comment,
      ),
    });
    return { ...current, annotations };
  }
  if (operation.type === "delete_annotation_comment") {
    const annotation = current.annotations.get(operation.annotationId);
    if (!annotation?.comments.some((comment) => comment.id === operation.commentId)) {
      return current;
    }
    const annotations = new Map(current.annotations);
    /* Removing the last comment leaves the thread; only delete_annotation
       destroys it, so a thread never silently vanishes mid-edit. */
    annotations.set(annotation.id, {
      ...annotation,
      comments: annotation.comments.filter((comment) => comment.id !== operation.commentId),
    });
    return { ...current, annotations };
  }
  if (operation.type === "resolve_annotation" || operation.type === "reopen_annotation") {
    const annotation = current.annotations.get(operation.id);
    if (!annotation) return current;
    const resolved = operation.type === "resolve_annotation";
    const annotations = new Map(current.annotations);
    annotations.set(annotation.id, {
      ...annotation,
      status: resolved ? "resolved" : "open",
      resolvedAt: resolved ? operation.at : null,
    });
    return { ...current, annotations };
  }
  if (operation.type === "delete_annotation") {
    if (!current.annotations.has(operation.id)) return current;
    const annotations = new Map(current.annotations);
    annotations.delete(operation.id);
    return { ...current, annotations };
  }
  if (operation.type === "set_media_metadata") {
    const { metadata } = operation;
    const existing = current.mediaMetadata.get(metadata.contentHash);
    const blank =
      metadata.name.trim() === "" &&
      metadata.alt.trim() === "" &&
      (metadata.folder ?? "").trim() === "";
    if (blank && !existing) {
      return current;
    }
    const mediaMetadata = new Map(current.mediaMetadata);
    if (blank) {
      mediaMetadata.delete(metadata.contentHash);
    } else {
      mediaMetadata.set(metadata.contentHash, {
        ...metadata,
        name: metadata.name.trim(),
        alt: metadata.alt.trim(),
        folder: (metadata.folder ?? "").trim(),
      });
    }
    return { ...current, mediaMetadata };
  }
  if (operation.type === "set_prompt") {
    const prompts = new Map(current.prompts);
    prompts.set(operation.prompt.id, operation.prompt);
    return { ...current, prompts };
  }
  if (operation.type === "delete_prompt") {
    if (!current.prompts.has(operation.id)) return current;
    const prompts = new Map(current.prompts);
    prompts.delete(operation.id);
    return { ...current, prompts };
  }
  if (operation.type === "record_provider_import") {
    const importReceipts = current.importReceipts.filter(
      (receipt) =>
        receipt.provider !== operation.receipt.provider ||
        receipt.sourceKey !== operation.receipt.sourceKey ||
        receipt.sourcePath !== operation.receipt.sourcePath,
    );
    return {
      ...current,
      importReceipts: [...importReceipts, operation.receipt],
    };
  }
  if (operation.type === "set_active_note") {
    if (operation.noteId !== null && current.nodes.get(operation.noteId)?.kind !== "note") {
      return current;
    }
    if (operation.noteId === current.activeNoteId) {
      return current;
    }
    return {
      ...current,
      activeNoteId: operation.noteId,
      focusedNodeId: operation.noteId ?? current.focusedNodeId,
      panes: syncPanes(
        current.panes,
        operation.noteId,
        current.sourceNodes,
        opensNotesInTabs(current.settings),
      ),
    };
  }
  if (operation.type === "update_settings") {
    const settings = { ...operation.settings };
    for (const key of REPLICATED_SETTING_KEYS) {
      if (current.settings[key] === undefined) {
        delete settings[key];
      } else {
        settings[key] = current.settings[key];
      }
    }
    return { ...current, settings };
  }
  if (operation.type === "set_math_macros") {
    return { ...current, settings: { ...current.settings, mathMacros: operation.macros } };
  }
  if (operation.type === "set_database_view") {
    const settings = withDatabaseView(
      current.settings,
      operation.folderId,
      operation.view,
      (id) => current.sourceNodes.get(id)?.kind === "folder",
    );
    return settings === current.settings
      ? current
      : { ...current, settings, visibleIds: visibleRows({ ...current, settings }) };
  }
  if (operation.type === "attach_image") {
    if (current.images.has(operation.image.id)) {
      return current;
    }
    const images = new Map(current.images);
    images.set(operation.image.id, operation.image);
    return { ...current, images };
  }
  if (operation.type === "save_document") {
    return withSavedDocument(current, operation, operation.at);
  }
  if (operation.type === "set_note_property") {
    if (current.sourceNodes.get(operation.property.noteId)?.kind !== "note") {
      return current;
    }
    try {
      const currentProperties = current.propertiesByNoteId.get(operation.property.noteId) ?? [];
      const nextProperties = upsertNoteProperty(currentProperties, operation.property, {
        personIds: new Set(current.people.keys()),
      });
      const propertiesByNoteId = new Map(current.propertiesByNoteId);
      propertiesByNoteId.set(operation.property.noteId, nextProperties);
      return {
        ...current,
        ...touchedNote(current, operation.property.noteId, operation.at),
        propertiesByNoteId,
      };
    } catch (error) {
      if (isPropertyValidationError(error)) return current;
      throw error;
    }
  }
  if (operation.type === "remove_note_property") {
    const currentProperties = current.propertiesByNoteId.get(operation.noteId);
    if (!currentProperties) return current;
    try {
      const nextProperties = removeNoteProperty(currentProperties, operation.propertyId);
      const propertiesByNoteId = new Map(current.propertiesByNoteId);
      if (nextProperties.length === 0) propertiesByNoteId.delete(operation.noteId);
      else propertiesByNoteId.set(operation.noteId, nextProperties);
      return {
        ...current,
        ...touchedNote(current, operation.noteId, operation.at),
        propertiesByNoteId,
      };
    } catch (error) {
      if (isPropertyValidationError(error)) return current;
      throw error;
    }
  }
  if (operation.type === "reorder_note_properties") {
    const currentProperties = current.propertiesByNoteId.get(operation.noteId);
    if (!currentProperties) return current;
    try {
      const nextProperties = reorderNoteProperties(currentProperties, operation.orderedPropertyIds);
      const propertiesByNoteId = new Map(current.propertiesByNoteId);
      propertiesByNoteId.set(operation.noteId, nextProperties);
      return {
        ...current,
        ...touchedNote(current, operation.noteId, operation.at),
        propertiesByNoteId,
      };
    } catch (error) {
      if (isPropertyValidationError(error)) return current;
      throw error;
    }
  }
  if (operation.type === "set_note_property_template") {
    try {
      return {
        ...current,
        propertyTemplates: upsertPropertyTemplate(current.propertyTemplates, operation.template),
      };
    } catch (error) {
      if (isPropertyValidationError(error)) return current;
      throw error;
    }
  }
  if (operation.type === "delete_note_property_template") {
    try {
      return {
        ...current,
        propertyTemplates: deletePropertyTemplate(current.propertyTemplates, operation.templateId),
      };
    } catch (error) {
      if (isPropertyValidationError(error)) return current;
      throw error;
    }
  }
  if (operation.type === "reorder_note_property_templates") {
    try {
      return {
        ...current,
        propertyTemplates: reorderPropertyTemplates(
          current.propertyTemplates,
          operation.orderedTemplateIds,
        ),
      };
    } catch (error) {
      if (isPropertyValidationError(error)) return current;
      throw error;
    }
  }

  const sourceNodes = reduceOperation(current.sourceNodes, operation);
  if (sourceNodes === current.sourceNodes) {
    return current;
  }
  let documents: ReadonlyMap<string, DocumentRecord> = current.documents;
  let expandedIds: ReadonlySet<string> = current.expandedIds;
  let focusedNodeId = current.focusedNodeId;
  let activeNoteId = current.activeNoteId;
  let projection: ReferenceProjection | null = null;
  let calendarReferences: Pick<RendererState, "calendarReferences"> | null = null;
  if (operation.type === "create_note") {
    const withCreated = new Map(documents);
    withCreated.set(operation.id, {
      noteId: operation.id,
      documentJson: operation.documentJson,
      markdown: operation.markdown,
      revision: 0,
      wordCount: 0,
      hasLosslessMarkdown: hasLosslessMarkdown(operation.documentJson),
    });
    documents = withCreated;
    // Journal entries open in the journal view, never in the notes panes,
    // so creating one must not steal the workspace's active note.
    if (operation.placement.parentId !== JOURNAL_ROOT_ID) {
      activeNoteId = operation.id;
      focusedNodeId = operation.id;
    }
    projection = updateNoteReferences(
      referenceState(current),
      operation.id,
      extractReferences(operation.documentJson),
    );
    calendarReferences = calendarReferencesAfter(current, operation.id, operation.documentJson);
  }
  if (operation.type === "create_folder") {
    const withCreated = new Set(expandedIds);
    withCreated.add(operation.id);
    expandedIds = withCreated;
    focusedNodeId = operation.id;
  }
  let images: ReadonlyMap<string, WorkspaceImage> = current.images;
  if (operation.type === "purge_subtree") {
    const purgedNoteIds = [...documents.keys()].filter((noteId) => !sourceNodes.has(noteId));
    documents = new Map([...documents].filter(([noteId]) => sourceNodes.has(noteId)));
    expandedIds = new Set([...expandedIds].filter((id) => sourceNodes.get(id)?.kind === "folder"));
    images = new Map([...images].filter(([, image]) => sourceNodes.has(image.noteId)));
    const propertiesByNoteId = new Map(
      [...current.propertiesByNoteId].filter(([noteId]) => sourceNodes.has(noteId)),
    );
    projection = removeSourceNotes(referenceState(current), purgedNoteIds);
    return derive({
      ...current,
      sourceNodes,
      documents,
      expandedIds,
      focusedNodeId,
      activeNoteId,
      images,
      propertiesByNoteId,
      tasks: detachTasksForNotes(current.tasks, sourceNodes, operation.trashedBefore),
      ...projection,
    });
  }
  return derive({
    ...current,
    sourceNodes,
    documents,
    expandedIds,
    focusedNodeId,
    activeNoteId,
    images,
    ...projection,
    ...calendarReferences,
  });
}

export function reduceImportBatch(
  current: RendererState,
  operations: readonly WorkspaceOperation[],
): RendererState | null {
  if (
    operations.length < 256 ||
    !operations.some((operation) => operation.type === "record_provider_import") ||
    operations.some(
      (operation) =>
        ![
          "create_tag",
          "create_folder",
          "create_note",
          "rename_node",
          "save_document",
          "attach_image",
          "set_note_property",
          "remove_note_property",
          "record_provider_import",
        ].includes(operation.type) ||
        ((operation.type === "create_folder" || operation.type === "create_note") &&
          operation.placement.position.type !== "last"),
    )
  ) {
    return null;
  }
  const sourceNodes = new Map(current.sourceNodes);
  const documents = new Map(current.documents);
  const tags = new Map(current.tags);
  const images = new Map(current.images);
  const propertiesByNoteId = new Map(current.propertiesByNoteId);
  const importReceipts = new Map(
    current.importReceipts.map((receipt) => [
      `${receipt.provider}\0${receipt.sourceKey}\0${receipt.sourcePath}`,
      receipt,
    ]),
  );
  const references = new Map<string, NoteReferences>(
    [...current.outgoingReferences].map(([noteId, targets]) => [noteId, { noteId, targets }]),
  );
  const lastRankByParent = new Map<string | null, number>();
  for (const node of sourceNodes.values()) {
    if (node.deletedAt === null) {
      lastRankByParent.set(
        node.parentId,
        Math.max(lastRankByParent.get(node.parentId) ?? 0, node.rank),
      );
    }
  }
  let focusedNodeId = current.focusedNodeId;
  let activeNoteId = current.activeNoteId;
  const expandedIds = new Set(current.expandedIds);
  for (const operation of operations) {
    if (operation.type === "create_tag") {
      tags.set(operation.tag.id, operation.tag);
    } else if (operation.type === "create_folder" || operation.type === "create_note") {
      const parentId = operation.placement.parentId;
      const rank = (lastRankByParent.get(parentId) ?? 0) + 1024;
      lastRankByParent.set(parentId, rank);
      sourceNodes.set(operation.id, {
        id: operation.id,
        kind: operation.type === "create_folder" ? "folder" : "note",
        parentId,
        rank,
        title: operation.title,
        icon: null,
        coverImageId: null,
        coverGradient: null,
        coverFullWidth: false,
        coverPositionX: 50,
        coverPositionY: 50,
        coverZoom: 1,
        createdAt: operation.at,
        updatedAt: operation.at,
        deletedAt: null,
        pinnedAt: null,
        lockedAt: null,
      });
      focusedNodeId = operation.id;
      if (operation.type === "create_folder") {
        expandedIds.add(operation.id);
      } else {
        activeNoteId = operation.id;
        documents.set(operation.id, {
          noteId: operation.id,
          documentJson: operation.documentJson,
          markdown: operation.markdown,
          revision: 0,
          wordCount: 0,
          hasLosslessMarkdown: hasLosslessMarkdown(operation.documentJson),
        });
      }
    } else if (operation.type === "rename_node") {
      const node = sourceNodes.get(operation.id);
      if (node) {
        sourceNodes.set(operation.id, {
          ...node,
          title: operation.title,
          updatedAt: operation.at,
        });
      }
    } else if (operation.type === "save_document") {
      const document = documents.get(operation.noteId);
      if (document) {
        documents.set(operation.noteId, {
          ...document,
          documentJson: operation.documentJson,
          markdown: operation.markdown,
          wordCount: operation.wordCount,
          hasLosslessMarkdown: hasLosslessMarkdown(operation.documentJson),
        });
        references.set(operation.noteId, {
          noteId: operation.noteId,
          targets: extractReferences(operation.documentJson),
        });
      }
    } else if (operation.type === "attach_image") {
      images.set(operation.image.id, operation.image);
    } else if (operation.type === "remove_note_property") {
      const properties = propertiesByNoteId.get(operation.noteId) ?? [];
      propertiesByNoteId.set(
        operation.noteId,
        properties.filter((property) => property.id !== operation.propertyId),
      );
    } else if (operation.type === "set_note_property") {
      const properties = propertiesByNoteId.get(operation.property.noteId) ?? [];
      propertiesByNoteId.set(
        operation.property.noteId,
        upsertNoteProperty(properties, operation.property, {
          personIds: new Set(current.people.keys()),
        }),
      );
    } else if (operation.type === "record_provider_import") {
      importReceipts.set(
        `${operation.receipt.provider}\0${operation.receipt.sourceKey}\0${operation.receipt.sourcePath}`,
        operation.receipt,
      );
    }
  }
  return derive({
    ...current,
    sourceNodes,
    documents,
    tags,
    images,
    propertiesByNoteId,
    importReceipts: [...importReceipts.values()],
    expandedIds,
    focusedNodeId,
    activeNoteId,
    ...buildReferenceProjection([...references.values()]),
  });
}

export function reduceReferenceOperation(
  current: RendererState,
  operation: ReferenceOperation,
): RendererState {
  if (operation.type === "create_tag") {
    if (current.tags.has(operation.tag.id)) {
      return current;
    }
    const tags = new Map(current.tags);
    tags.set(operation.tag.id, operation.tag);
    return { ...current, tags };
  }
  if (operation.type === "rename_tag") {
    const existing = current.tags.get(operation.id);
    if (!existing || existing.name === operation.name) {
      return current;
    }
    const tags = new Map(current.tags);
    tags.set(operation.id, { ...existing, name: operation.name, updatedAt: Date.now() });
    return { ...current, tags };
  }
  if (operation.type === "recolor_tag") {
    const existing = current.tags.get(operation.id);
    if (!existing || existing.color === operation.color) {
      return current;
    }
    const tags = new Map(current.tags);
    tags.set(operation.id, { ...existing, color: operation.color, updatedAt: Date.now() });
    return { ...current, tags };
  }
  if (operation.type === "delete_tag") {
    if (!current.tags.has(operation.id)) {
      return current;
    }
    const tags = new Map(current.tags);
    tags.delete(operation.id);
    return {
      ...current,
      tags,
      tasks: unlinkFromTasks(current.tasks, "tagIds", operation.id),
      incomingReferences: removeTarget(
        current.incomingReferences,
        referenceKey("tag", operation.id),
      ),
    };
  }
  if (operation.type === "create_person") {
    if (current.people.has(operation.person.id)) {
      return current;
    }
    const people = new Map(current.people);
    people.set(operation.person.id, operation.person);
    return { ...current, people };
  }
  if (operation.type === "rename_person") {
    const existing = current.people.get(operation.id);
    if (!existing || existing.name === operation.name) {
      return current;
    }
    const people = new Map(current.people);
    people.set(operation.id, { ...existing, name: operation.name, updatedAt: Date.now() });
    return { ...current, people };
  }
  if (operation.type === "recolor_person") {
    const existing = current.people.get(operation.id);
    if (!existing || existing.color === operation.color) {
      return current;
    }
    const people = new Map(current.people);
    people.set(operation.id, { ...existing, color: operation.color, updatedAt: Date.now() });
    return { ...current, people };
  }
  if (!current.people.has(operation.id)) {
    return current;
  }
  const people = new Map(current.people);
  people.delete(operation.id);
  return {
    ...current,
    people,
    tasks: unlinkFromTasks(current.tasks, "assigneeIds", operation.id),
    incomingReferences: removeTarget(
      current.incomingReferences,
      referenceKey("person", operation.id),
    ),
  };
}
