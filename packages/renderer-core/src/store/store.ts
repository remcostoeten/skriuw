import type {
  HistoryHeader,
  MediaMetadata,
  NoteProperty,
  OperationAck,
  WorkspaceImage,
  WorkspaceNode,
  WorkspaceOperation,
  WorkspaceSnapshot,
  WorkspacePrompt,
  WorkspaceAnnotation,
  WorkspaceDelta,
  WorkspaceDocument,
  WorkspaceTask,
  NoteLockState,
  SyncCapabilityView,
} from "../contracts/workspace";
import { DATABASE_VIEWS_KEY, withDatabaseView } from "../database/config";
import { replaceCalendarReferences } from "../references/calendar-references";
import { extractReferences } from "../references/extract";
import {
  buildReferenceProjection,
  removeSourceNotes,
  removeTarget,
  updateNoteReferences,
  type ReferenceProjection,
} from "../references/projection";
import {
  emptyReferenceBootstrap,
  referenceKey,
  type NoteReferences,
  type PersonRecord,
  type ReferenceBootstrap,
  type ReferenceOperation,
  type TagRecord,
} from "../references/types";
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
import { JOURNAL_ROOT_ID } from "../journal/constants";
import { opensNotesInTabs } from "../settings/open-notes-in-tabs";
import { reconcileLinkedTasks } from "./linked-tasks";
import { reduceOperation } from "./operations";
import {
  DEFAULT_SPLIT_ORIENTATION,
  DEFAULT_SPLIT_RATIO,
  PRIMARY_PANE_ID,
  defaultPanes,
  syncPanes,
} from "./panes";
import { ancestorIds, buildNodeIndex, orderAvailableNodes, visibleTreeRange } from "./tree";
import { isVirtualRow, visibleRows, withActiveNoteSpace } from "./tree-view";
import type {
  DocumentRecord,
  CoVisits,
  Equality,
  Listener,
  NoteMetadata,
  RendererState,
  RendererStore,
  Selector,
  TreeSelectionMode,
  ReplaceOptions,
} from "./types";

type Subscriber<T = unknown> = {
  active: boolean;
  selector: Selector<T>;
  equality: Equality<T>;
  selected: T;
  listener: Listener;
};

function strictEqual<T>(left: T, right: T): boolean {
  return Object.is(left, right);
}

const MAX_CO_VISIT_SOURCES = 100;
const MAX_CO_VISIT_NEIGHBOURS = 12;

function recordCoVisit(current: CoVisits, sourceId: string, targetId: string): CoVisits {
  const next = new Map(current);
  const at = Date.now();
  for (const [from, to] of [
    [sourceId, targetId],
    [targetId, sourceId],
  ] as const) {
    const neighbours = new Map(next.get(from));
    const previous = neighbours.get(to);
    neighbours.set(to, { count: (previous?.count ?? 0) + 1, lastVisitedAt: at });
    next.set(
      from,
      new Map(
        [...neighbours.entries()]
          .sort((a, b) => b[1].count - a[1].count || b[1].lastVisitedAt - a[1].lastVisitedAt)
          .slice(0, MAX_CO_VISIT_NEIGHBOURS),
      ),
    );
  }
  while (next.size > MAX_CO_VISIT_SOURCES) {
    const oldest = [...next.entries()].sort((a, b) => {
      function latest(entries: ReadonlyMap<string, { lastVisitedAt: number }>) {
        return Math.max(...[...entries.values()].map((entry) => entry.lastVisitedAt));
      }
      return latest(a[1]) - latest(b[1]);
    })[0]?.[0];
    if (!oldest) break;
    next.delete(oldest);
  }
  return next;
}

function hasLosslessMarkdown(documentJson: unknown): boolean {
  if (typeof documentJson !== "object" || documentJson === null) return false;
  const content = (documentJson as { content?: unknown }).content;
  return (
    Array.isArray(content) &&
    content.some(
      (node) =>
        typeof node === "object" &&
        node !== null &&
        (node as { type?: unknown }).type === "raw_markdown",
    )
  );
}

/**
 * Chooses between the renderer's record and a freshly read one so a remote
 * reconcile never rewinds a document and never hands unchanged notes a new
 * identity. Null means the fresh record should be adopted.
 */
function retainedDocument(
  current: DocumentRecord | undefined,
  fresh: WorkspaceDocument,
): DocumentRecord | null {
  if (!current) return null;
  if (current.revision > fresh.revision) return current;
  if (current.revision === fresh.revision && current.markdown === fresh.markdown) return current;
  return null;
}

function documentFromRecord(fresh: WorkspaceDocument): DocumentRecord {
  return { ...fresh, hasLosslessMarkdown: hasLosslessMarkdown(fresh.documentJson) };
}

/**
 * Whether two node records place and label a node identically. Timestamps and
 * icons are deliberately excluded: they never move a row, so a change to them
 * alone must not rebuild the tree index.
 */
function nodePlacementEqual(left: WorkspaceNode, right: WorkspaceNode): boolean {
  return (
    left.id === right.id &&
    left.kind === right.kind &&
    left.parentId === right.parentId &&
    left.rank === right.rank &&
    left.title === right.title &&
    left.deletedAt === right.deletedAt &&
    left.pinnedAt === right.pinnedAt &&
    (left.lockedAt ?? null) === (right.lockedAt ?? null) &&
    (left.coverImageId ?? null) === (right.coverImageId ?? null) &&
    (left.coverGradient ?? null) === (right.coverGradient ?? null) &&
    (left.coverFullWidth ?? false) === (right.coverFullWidth ?? false) &&
    (left.coverPositionX ?? 50) === (right.coverPositionX ?? 50) &&
    (left.coverPositionY ?? 50) === (right.coverPositionY ?? 50) &&
    (left.coverZoom ?? 1) === (right.coverZoom ?? 1)
  );
}

function nodeRecordEqual(left: WorkspaceNode, right: WorkspaceNode): boolean {
  return (
    nodePlacementEqual(left, right) &&
    left.icon === right.icon &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt
  );
}

function nodeListPlacementEqual(
  current: ReadonlyMap<string, WorkspaceNode>,
  fresh: ReadonlyMap<string, WorkspaceNode>,
): boolean {
  if (current.size !== fresh.size) return false;
  for (const [id, node] of fresh) {
    const existing = current.get(id);
    if (!existing || !nodePlacementEqual(existing, node)) return false;
  }
  return true;
}

/**
 * Reuses node objects whose every field is unchanged so row subscribers keep
 * their identity; returns the current map itself when nothing differs.
 */
function mergeNodeRecords(
  current: ReadonlyMap<string, WorkspaceNode>,
  fresh: ReadonlyMap<string, WorkspaceNode>,
): ReadonlyMap<string, WorkspaceNode> {
  let changed = current.size !== fresh.size;
  const merged = new Map<string, WorkspaceNode>();
  for (const [id, node] of fresh) {
    const existing = current.get(id);
    if (existing && nodeRecordEqual(existing, node)) {
      merged.set(id, existing);
    } else {
      merged.set(id, node);
      changed = true;
    }
  }
  return changed ? merged : current;
}

function metadataFor(
  node: WorkspaceNode,
  document: DocumentRecord | undefined,
  previous: NoteMetadata | undefined,
): NoteMetadata {
  const wordCount = document?.wordCount ?? 0;
  if (
    previous &&
    previous.title === node.title &&
    previous.wordCount === wordCount &&
    previous.updatedAt === node.updatedAt
  ) {
    return previous;
  }
  return { title: node.title, wordCount, updatedAt: node.updatedAt };
}

function compareHistoryHeaders(left: HistoryHeader, right: HistoryHeader): number {
  if (left.createdAt !== right.createdAt) {
    return right.createdAt - left.createdAt;
  }
  if (left.versionId === right.versionId) {
    return 0;
  }
  return left.versionId < right.versionId ? -1 : 1;
}

function derive(
  base: Omit<
    RendererState,
    "nodes" | "childrenByParent" | "nodeOrder" | "noteIds" | "visibleIds" | "metadata"
  >,
): RendererState {
  const ordered = orderAvailableNodes([...base.sourceNodes.values()]);
  const index = buildNodeIndex(ordered);
  const metadata = new Map<string, NoteMetadata>();
  const noteIds: string[] = [];
  for (const node of ordered) {
    if (node.kind !== "note") {
      continue;
    }
    // Journal entries keep metadata (titles, saves, editor state) but stay
    // out of the note navigation order, mirroring their hidden tree rows.
    if (node.parentId !== JOURNAL_ROOT_ID) {
      noteIds.push(node.id);
    }
    metadata.set(node.id, {
      title: node.title,
      wordCount: base.documents.get(node.id)?.wordCount ?? 0,
      updatedAt: node.updatedAt,
    });
  }
  const activeNoteId =
    base.activeNoteId !== null && metadata.has(base.activeNoteId) ? base.activeNoteId : null;
  const focusedNodeId =
    base.focusedNodeId !== null &&
    (index.nodes.has(base.focusedNodeId) || isVirtualRow(base.focusedNodeId))
      ? base.focusedNodeId
      : activeNoteId;
  const editingNodeId =
    base.editingNodeId !== null && index.nodes.has(base.editingNodeId) ? base.editingNodeId : null;
  const selectedNodeIds = new Set([...base.selectedNodeIds].filter((id) => index.nodes.has(id)));
  const selectionAnchorId =
    base.selectionAnchorId !== null && index.nodes.has(base.selectionAnchorId)
      ? base.selectionAnchorId
      : null;
  const panes = syncPanes(
    base.panes,
    activeNoteId,
    base.sourceNodes,
    opensNotesInTabs(base.settings),
  );
  return {
    ...base,
    ...index,
    panes,
    noteIds,
    visibleIds: visibleRows({ ...base, ...index }),
    activeNoteId,
    focusedNodeId,
    selectedNodeIds,
    selectionAnchorId,
    editingNodeId,
    metadata,
  };
}

function calendarReferencesAfter(
  current: RendererState,
  noteId: string,
  documentJson: unknown,
): Pick<RendererState, "calendarReferences"> | null {
  const calendarReferences = replaceCalendarReferences(
    current.calendarReferences,
    noteId,
    documentJson,
  );
  return calendarReferences === null ? null : { calendarReferences };
}

function referenceState(current: RendererState): ReferenceProjection {
  return {
    outgoingReferences: current.outgoingReferences,
    incomingReferences: current.incomingReferences,
  };
}

export const UNCONFIGURED_NOTE_LOCK: NoteLockState = {
  configured: false,
  unlocked: false,
  kind: null,
  hint: null,
  failedAttempts: 0,
  nextAttemptAt: null,
  lockedNoteCount: 0,
};

export function createInitialState(
  snapshot: WorkspaceSnapshot,
  expandedFolderIds?: readonly string[],
  references: ReferenceBootstrap = emptyReferenceBootstrap(),
): RendererState {
  const sourceNodes = new Map<string, WorkspaceNode>();
  for (const node of snapshot.nodes) {
    sourceNodes.set(node.id, node);
  }
  const documents = new Map<string, DocumentRecord>();
  for (const document of snapshot.documents) {
    documents.set(document.noteId, {
      ...document,
      hasLosslessMarkdown: hasLosslessMarkdown(document.documentJson),
    });
  }
  const requestedExpansion =
    expandedFolderIds ??
    snapshot.nodes.filter((node) => node.kind === "folder").map((node) => node.id);
  const expandedIds = new Set(
    requestedExpansion.filter((id) => sourceNodes.get(id)?.kind === "folder"),
  );
  const historyHeaders = new Map<string, HistoryHeader[]>();
  for (const header of snapshot.historyHeaders) {
    const existing = historyHeaders.get(header.noteId) ?? [];
    existing.push(header);
    historyHeaders.set(header.noteId, existing);
  }
  for (const headers of historyHeaders.values()) {
    headers.sort(compareHistoryHeaders);
  }
  const rememberedNoteId =
    snapshot.settings.rememberLastNote === false ? null : snapshot.activeNoteId;
  const tags = new Map<string, TagRecord>();
  for (const tag of references.tags) {
    tags.set(tag.id, tag);
  }
  const people = new Map<string, PersonRecord>();
  for (const person of references.people) {
    people.set(person.id, person);
  }
  const images = new Map<string, WorkspaceImage>();
  for (const image of snapshot.images ?? []) {
    images.set(image.id, image);
  }
  const mediaMetadata = new Map<string, MediaMetadata>();
  for (const metadata of snapshot.mediaMetadata ?? []) {
    mediaMetadata.set(metadata.contentHash, metadata);
  }
  const tasks = new Map<string, WorkspaceTask>();
  for (const task of snapshot.tasks ?? []) tasks.set(task.id, task);
  const annotations = new Map<string, WorkspaceAnnotation>();
  for (const annotation of snapshot.annotations ?? []) annotations.set(annotation.id, annotation);
  const prompts = new Map<string, WorkspacePrompt>();
  for (const prompt of snapshot.prompts ?? []) prompts.set(prompt.id, prompt);
  const propertiesByNoteId = new Map<string, NoteProperty[]>();
  for (const property of snapshot.properties ?? []) {
    const properties = propertiesByNoteId.get(property.noteId) ?? [];
    properties.push(property);
    propertiesByNoteId.set(property.noteId, properties);
  }
  for (const properties of propertiesByNoteId.values()) {
    properties.sort((left, right) => left.position - right.position);
  }
  const propertyTemplates = [...(snapshot.propertyTemplates ?? [])].sort(
    (left, right) => left.position - right.position,
  );
  const derived = derive({
    sourceNodes,
    expandedIds,
    treeView: null,
    panes: defaultPanes(rememberedNoteId),
    splitOrientation: DEFAULT_SPLIT_ORIENTATION,
    splitRatio: DEFAULT_SPLIT_RATIO,
    focusedPaneId: PRIMARY_PANE_ID,
    closedTabsByPaneId: new Map(),
    editorModeByNoteId: new Map(),
    annotatingNoteId: null,
    activeNoteId: rememberedNoteId,
    focusedNodeId: rememberedNoteId,
    selectedNodeIds: new Set(),
    selectionAnchorId: null,
    editingNodeId: null,
    documents,
    historyHeaders,
    settings: snapshot.settings,
    tags,
    people,
    images,
    mediaMetadata,
    tasks,
    annotations,
    prompts,
    propertiesByNoteId,
    propertyTemplates,
    importReceipts: snapshot.importReceipts ?? [],
    syncCapability: snapshot.syncCapability ?? null,
    calendars: snapshot.calendars ?? [],
    calendarReferences: snapshot.calendarReferences ?? [],
    ...buildReferenceProjection(references.references),
    coVisits: new Map(),
    noteLock: UNCONFIGURED_NOTE_LOCK,
  });
  if (derived.activeNoteId === null) {
    const firstNote = derived.noteIds[0];
    if (firstNote) {
      return {
        ...derived,
        activeNoteId: firstNote,
        focusedNodeId: firstNote,
        panes: syncPanes(derived.panes, firstNote, derived.sourceNodes),
      };
    }
  }
  return derived;
}

type SavedDocument = {
  noteId: string;
  documentJson: unknown;
  markdown: string;
  wordCount: number;
};

/**
 * Projects a document write onto the renderer state. Task operations carry the
 * rewritten source document alongside their record, so the same projection has
 * to run for them: without it the record advances, the acknowledgement bumps
 * the stored revision, and the untouched local document silently reverts the
 * change on the note's next save.
 */
/**
 * Mirrors the backend's `touch_note` for property edits, so a note's updated
 * time moves when its properties change instead of only after a restart.
 */
function touchedNote(
  current: RendererState,
  noteId: string,
  at: number,
): Pick<RendererState, "sourceNodes" | "metadata"> {
  const sourceNode = current.sourceNodes.get(noteId);
  const noteMetadata = current.metadata.get(noteId);
  let sourceNodes = current.sourceNodes;
  let metadata = current.metadata;
  if (sourceNode && sourceNode.updatedAt !== at) {
    const patched = new Map(current.sourceNodes);
    patched.set(noteId, { ...sourceNode, updatedAt: at });
    sourceNodes = patched;
  }
  if (noteMetadata && noteMetadata.updatedAt !== at) {
    const patched = new Map(current.metadata);
    patched.set(noteId, { ...noteMetadata, updatedAt: at });
    metadata = patched;
  }
  return { sourceNodes, metadata };
}

function withSavedDocument(
  current: RendererState,
  saved: SavedDocument | null,
  at: number,
): RendererState {
  if (!saved) {
    return current;
  }
  const existing = current.documents.get(saved.noteId);
  if (!existing) {
    return current;
  }
  const contentChanged =
    existing.documentJson !== saved.documentJson ||
    existing.markdown !== saved.markdown ||
    existing.wordCount !== saved.wordCount;
  let documents = current.documents;
  if (contentChanged) {
    const nextDocuments = new Map(current.documents);
    nextDocuments.set(saved.noteId, {
      ...existing,
      documentJson: saved.documentJson,
      markdown: saved.markdown,
      wordCount: saved.wordCount,
      hasLosslessMarkdown: hasLosslessMarkdown(saved.documentJson),
    });
    documents = nextDocuments;
  }
  const sourceNode = current.sourceNodes.get(saved.noteId);
  let sourceNodes = current.sourceNodes;
  if (sourceNode && sourceNode.updatedAt !== at) {
    const nextSourceNodes = new Map(current.sourceNodes);
    nextSourceNodes.set(saved.noteId, { ...sourceNode, updatedAt: at });
    sourceNodes = nextSourceNodes;
  }
  const projection =
    existing.documentJson === saved.documentJson
      ? {}
      : {
          ...updateNoteReferences(
            referenceState(current),
            saved.noteId,
            extractReferences(saved.documentJson),
          ),
          ...calendarReferencesAfter(current, saved.noteId, saved.documentJson),
        };
  // Saves cannot change tree structure (ordering is rank/parentId/deletedAt),
  // so skip derive: rebuilding the index would hand every unchanged record a
  // new identity and re-render the shell on the typing path.
  const noteMetadata = current.metadata.get(saved.noteId);
  let metadata: ReadonlyMap<string, NoteMetadata> = current.metadata;
  if (
    noteMetadata &&
    (noteMetadata.wordCount !== saved.wordCount || noteMetadata.updatedAt !== at)
  ) {
    const patched = new Map(current.metadata);
    patched.set(saved.noteId, {
      ...noteMetadata,
      wordCount: saved.wordCount,
      updatedAt: at,
    });
    metadata = patched;
  }
  const tasks = reconcileLinkedTasks(current.tasks, saved.noteId, saved.documentJson, at);
  if (
    !contentChanged &&
    sourceNodes === current.sourceNodes &&
    metadata === current.metadata &&
    tasks === current.tasks
  ) {
    return current;
  }
  return { ...current, sourceNodes, documents, metadata, tasks, ...projection };
}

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

function nodeRows(state: RendererState): readonly string[] {
  return state.visibleIds.filter((id) => !isVirtualRow(id));
}

function without(ids: ReadonlySet<string>, removed: string): ReadonlySet<string> {
  return new Set([...ids].filter((id) => id !== removed));
}

const REPLICATED_SETTING_KEYS = ["mathMacros", DATABASE_VIEWS_KEY] as const;

function reduceState(current: RendererState, operation: WorkspaceOperation): RendererState {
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
    if (!current.tasks.has(operation.task.id)) return current;
    const next = withSavedDocument(current, operation.document, operation.task.updatedAt);
    const tasks = new Map(next.tasks);
    tasks.set(operation.task.id, operation.task);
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

function reduceImportBatch(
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

function reduceReferenceOperation(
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

export function createRendererStore(initialState: RendererState): RendererStore {
  let state = initialState;
  let destroyed = false;
  const subscribers = new Set<Subscriber>();
  let publishing = false;
  let batchDepth = 0;
  const queuedUpdaters: ((state: RendererState) => RendererState)[] = [];

  function subscribe<T>(
    selector: Selector<T>,
    listener: Listener,
    equality: Equality<T> = strictEqual,
  ): () => void {
    if (destroyed) {
      throw new Error("renderer store is destroyed");
    }
    const subscriber: Subscriber<T> = {
      active: true,
      selector,
      equality,
      selected: selector(state),
      listener,
    };
    subscribers.add(subscriber as Subscriber);
    return () => {
      if (!subscriber.active) {
        return;
      }
      subscriber.active = false;
      subscribers.delete(subscriber as Subscriber);
    };
  }

  function notifySubscribers(failures: unknown[]): void {
    for (const subscriber of Array.from(subscribers)) {
      if (!subscriber.active) {
        continue;
      }
      let selected: unknown;
      try {
        selected = subscriber.selector(state);
        if (subscriber.equality(subscriber.selected, selected)) {
          continue;
        }
      } catch (error) {
        failures.push(error);
        continue;
      }
      subscriber.selected = selected;
      try {
        subscriber.listener();
      } catch (error) {
        failures.push(error);
      }
    }
  }

  function advance(updater: (current: RendererState) => RendererState): RendererState {
    const next = updater(state);
    return next.activeNoteId === state.activeNoteId ? next : withActiveNoteSpace(next);
  }

  function publish(alreadyChanged: boolean): boolean {
    const failures: unknown[] = [];
    let changed = alreadyChanged;
    publishing = true;
    if (alreadyChanged) {
      notifySubscribers(failures);
    }
    while (queuedUpdaters.length > 0) {
      const nextUpdater = queuedUpdaters.shift();
      if (!nextUpdater) {
        break;
      }
      const next = advance(nextUpdater);
      if (Object.is(next, state)) {
        continue;
      }
      state = next;
      changed = true;
      notifySubscribers(failures);
    }
    publishing = false;
    if (failures.length > 0) {
      throw new AggregateError(failures, "renderer store subscriber failure");
    }
    return changed;
  }

  function update(updater: (current: RendererState) => RendererState): boolean {
    if (destroyed) {
      throw new Error("renderer store is destroyed");
    }
    if (publishing) {
      queuedUpdaters.push(updater);
      return true;
    }
    if (batchDepth > 0) {
      const next = advance(updater);
      if (Object.is(next, state)) {
        return false;
      }
      state = next;
      return true;
    }
    queuedUpdaters.push(updater);
    return publish(false);
  }

  function batch(run: () => void): boolean {
    if (destroyed) {
      throw new Error("renderer store is destroyed");
    }
    if (publishing || batchDepth > 0) {
      run();
      return false;
    }
    const before = state;
    let changed = false;
    batchDepth += 1;
    try {
      run();
    } finally {
      batchDepth -= 1;
      changed = publish(!Object.is(state, before));
    }
    return changed;
  }

  function setSyncCapability(view: SyncCapabilityView): boolean {
    return update((current) => ({ ...current, syncCapability: view }));
  }

  function setActiveNote(id: string | null): boolean {
    return update((current) => {
      const reduced = reduceState(current, { type: "set_active_note", noteId: id });
      if (reduced === current) {
        return reduced;
      }
      const next = keepsSelection(reduced.selectedNodeIds, id)
        ? reduced
        : { ...reduced, selectedNodeIds: new Set<string>(), selectionAnchorId: null };
      if (current.activeNoteId === null || id === null || id === current.activeNoteId) {
        return next;
      }
      return { ...next, coVisits: recordCoVisit(next.coVisits, current.activeNoteId, id) };
    });
  }

  function keepsSelection(selected: ReadonlySet<string>, activeId: string | null): boolean {
    return (
      selected.size === 0 || (selected.size === 1 && activeId !== null && selected.has(activeId))
    );
  }

  function setFocusedNode(id: string | null): boolean {
    return update((current) => {
      if (id === current.focusedNodeId) {
        return current;
      }
      if (id !== null && !current.nodes.has(id) && !isVirtualRow(id)) {
        return current;
      }
      return { ...current, focusedNodeId: id };
    });
  }

  function selectTreeNode(id: string, mode: TreeSelectionMode): boolean {
    return update((current) => {
      if (!current.nodes.has(id)) {
        return current;
      }
      if (mode === "replace") {
        return {
          ...current,
          selectedNodeIds: new Set([id]),
          selectionAnchorId: id,
        };
      }
      if (mode === "toggle") {
        const selectedNodeIds = new Set(current.selectedNodeIds);
        if (selectedNodeIds.has(id)) {
          selectedNodeIds.delete(id);
        } else {
          selectedNodeIds.add(id);
        }
        return { ...current, selectedNodeIds, selectionAnchorId: id };
      }
      const anchorId = current.selectionAnchorId ?? current.focusedNodeId ?? id;
      return {
        ...current,
        selectedNodeIds: visibleTreeRange(nodeRows(current), anchorId, id),
        selectionAnchorId: anchorId,
      };
    });
  }

  function selectAllTreeNodes(): boolean {
    return update((current) => {
      const rows = nodeRows(current);
      if (rows.length === 0) {
        return current;
      }
      return {
        ...current,
        selectedNodeIds: new Set(rows),
        selectionAnchorId: rows[0] ?? null,
      };
    });
  }

  function clearTreeSelection(): boolean {
    return update((current) => {
      if (current.selectedNodeIds.size === 0 && current.selectionAnchorId === null) {
        return current;
      }
      return {
        ...current,
        selectedNodeIds: new Set(),
        selectionAnchorId: null,
      };
    });
  }

  function setEditingNode(id: string | null): boolean {
    return update((current) => {
      if (id === current.editingNodeId) {
        return current;
      }
      if (id !== null && !current.nodes.has(id)) {
        return current;
      }
      return { ...current, editingNodeId: id };
    });
  }

  function toggleExpanded(id: string): boolean {
    return update((current) => {
      const node = current.nodes.get(id);
      if (!node || node.kind !== "folder") {
        return current;
      }
      const expandedIds = new Set(current.expandedIds);
      const collapsing = expandedIds.delete(id);
      if (!collapsing) {
        expandedIds.add(id);
      }
      const treeView =
        collapsing && current.treeView?.shownIds.has(id)
          ? { ...current.treeView, shownIds: without(current.treeView.shownIds, id) }
          : current.treeView;
      let focusedNodeId = current.focusedNodeId;
      if (collapsing && focusedNodeId && ancestorIds(current.nodes, focusedNodeId).includes(id)) {
        focusedNodeId = id;
      }
      return {
        ...current,
        expandedIds,
        visibleIds: visibleRows({ ...current, expandedIds, treeView }),
        treeView,
        focusedNodeId,
      };
    });
  }

  function applyOperations(operations: readonly WorkspaceOperation[]): boolean {
    return update((current) => {
      const imported = reduceImportBatch(current, operations);
      if (imported) {
        return imported;
      }
      let next = current;
      for (const operation of operations) {
        next = reduceState(next, operation);
      }
      return next;
    });
  }

  function applyReferenceOperations(operations: readonly ReferenceOperation[]): boolean {
    return update((current) => {
      let next = current;
      for (const operation of operations) {
        next = reduceReferenceOperation(next, operation);
      }
      return next;
    });
  }

  function applyAck(ack: OperationAck): boolean {
    return update((current) => {
      let sourceNodes: Map<string, WorkspaceNode> | null = null;
      for (const change of ack.rankChanges) {
        const existing = (sourceNodes ?? current.sourceNodes).get(change.id);
        if (!existing || (existing.parentId === change.parentId && existing.rank === change.rank)) {
          continue;
        }
        sourceNodes ??= new Map(current.sourceNodes);
        sourceNodes.set(change.id, {
          ...existing,
          parentId: change.parentId,
          rank: change.rank,
        });
      }
      let documents: Map<string, DocumentRecord> | null = null;
      for (const revision of ack.revisions) {
        const existing = (documents ?? current.documents).get(revision.id);
        if (!existing || existing.revision === revision.revision) {
          continue;
        }
        documents ??= new Map(current.documents);
        documents.set(revision.id, { ...existing, revision: revision.revision });
      }
      if (sourceNodes === null && documents === null) {
        return current;
      }
      if (sourceNodes !== null) {
        return derive({ ...current, sourceNodes, documents: documents ?? current.documents });
      }
      // Revision-only acks touch nothing structural; keep every other identity.
      return { ...current, documents: documents ?? current.documents };
    });
  }

  function publishHistoryHeader(header: HistoryHeader): boolean {
    return update((current) => {
      if (!current.documents.has(header.noteId)) {
        return current;
      }
      const existing = current.historyHeaders.get(header.noteId) ?? [];
      if (existing.some((candidate) => candidate.versionId === header.versionId)) {
        return current;
      }
      const headers = existing.concat(header).sort(compareHistoryHeaders);
      const historyHeaders = new Map(current.historyHeaders);
      historyHeaders.set(header.noteId, headers);
      return { ...current, historyHeaders };
    });
  }

  function replaceFromSnapshot(
    snapshot: WorkspaceSnapshot,
    { keepNewerDocuments = true }: ReplaceOptions = {},
  ): boolean {
    return update((current) => {
      const fresh = createInitialState(snapshot, undefined, {
        tags: snapshot.tags ?? [...current.tags.values()],
        people: snapshot.people ?? [...current.people.values()],
        references:
          snapshot.references ??
          [...current.outgoingReferences.entries()].map(([noteId, targets]) => ({
            noteId,
            targets,
          })),
      });
      let documentsChanged = fresh.documents.size !== current.documents.size;
      const documents = new Map<string, DocumentRecord>();
      for (const document of snapshot.documents) {
        const retained = keepNewerDocuments
          ? retainedDocument(current.documents.get(document.noteId), document)
          : null;
        if (retained) {
          documents.set(document.noteId, retained);
        } else {
          documents.set(document.noteId, documentFromRecord(document));
          documentsChanged = true;
        }
      }
      const expandedIds = new Set(
        [...current.expandedIds].filter((id) => fresh.nodes.get(id)?.kind === "folder"),
      );
      const sourceNodes = mergeNodeRecords(current.sourceNodes, fresh.sourceNodes);
      const carried = {
        ...fresh,
        documents: documentsChanged ? documents : current.documents,
        expandedIds,
        treeView: current.treeView,
        panes: current.panes,
        splitOrientation: current.splitOrientation,
        splitRatio: current.splitRatio,
        focusedPaneId: current.focusedPaneId,
        closedTabsByPaneId: current.closedTabsByPaneId,
        editorModeByNoteId: current.editorModeByNoteId,
        activeNoteId: current.activeNoteId,
        focusedNodeId: current.focusedNodeId,
        selectedNodeIds: current.selectedNodeIds,
        selectionAnchorId: current.selectionAnchorId,
        editingNodeId: null,
        tags: fresh.tags,
        people: fresh.people,
        outgoingReferences: fresh.outgoingReferences,
        incomingReferences: fresh.incomingReferences,
        coVisits: current.coVisits,
        noteLock: current.noteLock,
      };
      if (!nodeListPlacementEqual(current.sourceNodes, fresh.sourceNodes)) {
        return derive({ ...carried, sourceNodes });
      }
      const metadata = new Map<string, NoteMetadata>();
      for (const [id, previous] of current.metadata) {
        const node = sourceNodes.get(id);
        if (node) metadata.set(id, metadataFor(node, carried.documents.get(id), previous));
      }
      return {
        ...carried,
        sourceNodes,
        nodes: current.nodes,
        childrenByParent: current.childrenByParent,
        nodeOrder: current.nodeOrder,
        noteIds: current.noteIds,
        visibleIds: visibleRows({
          ...carried,
          nodes: current.nodes,
          childrenByParent: current.childrenByParent,
        }),
        metadata,
      };
    });
  }

  function setNoteLock(noteLock: NoteLockState): boolean {
    return update((current) => {
      const previous = current.noteLock;
      if (
        previous.configured === noteLock.configured &&
        previous.unlocked === noteLock.unlocked &&
        previous.kind === noteLock.kind &&
        previous.hint === noteLock.hint &&
        previous.failedAttempts === noteLock.failedAttempts &&
        previous.nextAttemptAt === noteLock.nextAttemptAt &&
        previous.lockedNoteCount === noteLock.lockedNoteCount
      ) {
        return current;
      }
      return { ...current, noteLock };
    });
  }

  function applyRemoteDocuments(delta: WorkspaceDelta): boolean {
    return update((current) => {
      let documentsChanged = false;
      const documents = new Map(current.documents);
      let projection = referenceState(current);
      let { calendarReferences } = current;
      for (const document of delta.documents) {
        const existing = current.documents.get(document.noteId);
        if (retainedDocument(existing, document)) continue;
        documents.set(document.noteId, documentFromRecord(document));
        documentsChanged = true;
        calendarReferences =
          replaceCalendarReferences(calendarReferences, document.noteId, document.documentJson) ??
          calendarReferences;
        projection =
          updateNoteReferences(
            projection,
            document.noteId,
            extractReferences(document.documentJson),
          ) ?? projection;
      }
      let nodesChanged = false;
      let placementChanged = false;
      const sourceNodes = new Map(current.sourceNodes);
      for (const node of delta.nodes) {
        const existing = current.sourceNodes.get(node.id);
        if (existing && (nodeRecordEqual(existing, node) || existing.updatedAt > node.updatedAt)) {
          continue;
        }
        sourceNodes.set(node.id, node);
        nodesChanged = true;
        if (!existing || !nodePlacementEqual(existing, node)) placementChanged = true;
      }
      if (!documentsChanged && !nodesChanged) return current;
      const next = {
        ...current,
        documents: documentsChanged ? documents : current.documents,
        sourceNodes: nodesChanged ? sourceNodes : current.sourceNodes,
        ...projection,
        calendarReferences,
      };
      if (placementChanged) return derive(next);
      const metadata = new Map(current.metadata);
      for (const id of new Set([
        ...delta.documents.map((document) => document.noteId),
        ...delta.nodes.map((node) => node.id),
      ])) {
        const node = next.sourceNodes.get(id);
        if (!node || node.kind !== "note") continue;
        metadata.set(id, metadataFor(node, next.documents.get(id), current.metadata.get(id)));
      }
      return { ...next, metadata };
    });
  }

  return {
    getState: () => state,
    select: (selector) => selector(state),
    subscribe,
    createBinding<T>(selector: Selector<T>, equality: Equality<T> = strictEqual) {
      let selectedState = state;
      let selected = selector(state);
      return {
        getSnapshot: () => {
          if (selectedState === state) {
            return selected;
          }
          const next = selector(state);
          selectedState = state;
          if (!equality(selected, next)) {
            selected = next;
          }
          return selected;
        },
        subscribe: (listener) => subscribe(selector, listener, equality),
      };
    },
    update,
    batch,
    setActiveNote,
    setSyncCapability,
    setFocusedNode,
    selectTreeNode,
    selectAllTreeNodes,
    clearTreeSelection,
    setEditingNode,
    toggleExpanded,
    applyOperations,
    applyReferenceOperations,
    applyAck,
    publishHistoryHeader,
    replaceFromSnapshot,
    applyRemoteDocuments,
    setNoteLock,
    destroy: () => {
      destroyed = true;
      for (const subscriber of subscribers) {
        subscriber.active = false;
      }
      subscribers.clear();
    },
  };
}
