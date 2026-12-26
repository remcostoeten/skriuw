import type {
  HistoryHeader,
  MediaMetadata,
  NoteLockState,
  NoteProperty,
  OperationAck,
  SyncCapabilityView,
  WorkspaceAnnotation,
  WorkspaceDelta,
  WorkspaceImage,
  WorkspaceNode,
  WorkspaceOperation,
  WorkspacePrompt,
  WorkspaceSnapshot,
  WorkspaceTask,
} from "../contracts/workspace";
import { replaceCalendarReferences } from "../references/calendar-references";
import { extractReferences } from "../references/extract";
import { buildReferenceProjection, updateNoteReferences } from "../references/projection";
import {
  type PersonRecord,
  type ReferenceBootstrap,
  type ReferenceOperation,
  type TagRecord,
  emptyReferenceBootstrap,
} from "../references/types";
import {
  compareHistoryHeaders,
  derive,
  mergeNodeRecords,
  metadataFor,
  nodeListPlacementEqual,
  nodePlacementEqual,
  nodeRecordEqual,
  referenceState,
  strictEqual,
} from "./derived-state";
import { documentFromRecord, hasLosslessMarkdown, retainedDocument } from "./document-records";
import {
  DEFAULT_SPLIT_ORIENTATION,
  DEFAULT_SPLIT_RATIO,
  PRIMARY_PANE_ID,
  defaultPanes,
  syncPanes,
} from "./panes";
import {
  nodeRows,
  reduceImportBatch,
  reduceReferenceOperation,
  reduceState,
  without,
} from "./reducer";
import { ancestorIds, visibleTreeRange } from "./tree";
import { isVirtualRow, visibleRows, withActiveNoteSpace } from "./tree-view";
import type {
  CoVisits,
  DocumentRecord,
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
