import type { DatabaseView } from "../database/config";

export const WORKSPACE_PROTOCOL_VERSION = 1;

export type NodeKind = "note" | "folder";

export type WorkspaceNode = {
  id: string;
  kind: NodeKind;
  parentId: string | null;
  rank: number;
  title: string;
  icon: string | null;
  coverImageId?: string | null;
  coverGradient?: string | null;
  coverFullWidth?: boolean;
  coverPositionX?: number;
  coverPositionY?: number;
  coverZoom?: number;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  pinnedAt: number | null;
  lockedAt?: number | null;
};

/** Ciphertext plus what is needed to open it; mirrors `SealedPayload`. */
export type SealedPayload = {
  scheme: string;
  keyId: string;
  nonce: string;
  ciphertext: string;
};

export type WorkspaceDocument = {
  noteId: string;
  documentJson: unknown;
  markdown: string;
  revision: number;
  wordCount: number;
  /** Present while the note is locked: the plaintext fields hold a placeholder. */
  sealed?: SealedPayload | null;
};

export type NoteLockKind = "pin" | "passphrase";

/** Mirrors `contracts/generated/note-lock-state.schema.json`. */
export type NoteLockState = {
  configured: boolean;
  unlocked: boolean;
  kind: NoteLockKind | null;
  hint: string | null;
  failedAttempts: number;
  nextAttemptAt: number | null;
  lockedNoteCount: number;
};

/**
 * The subset of canonical state the renderer needs after specific notes
 * changed underneath it; mirrors `contracts/generated/workspace-delta.schema.json`.
 */
export type WorkspaceDelta = {
  documents: WorkspaceDocument[];
  nodes: WorkspaceNode[];
};

export type HistoryHeader = {
  noteId: string;
  versionId: string;
  createdAt: number;
  summary: string;
  additions?: number | null;
  deletions?: number | null;
  wordCount?: number | null;
};

export type WorkspaceSettings = {
  settingsVersion: number;
  theme: string;
  compactSidebar: boolean;
  showPageIcons: boolean;
  rememberLastNote: boolean;
  editorFont: string;
  editorLineHeight: string;
  showLineNumbers: boolean;
  editorPlaceholder: string;
} & Record<string, unknown>;

export type WorkspaceImage = {
  id: string;
  noteId: string;
  contentHash: string;
  mimeType: string;
  byteSize: number;
  width: number | null;
  height: number | null;
  createdAt: number;
};

/**
 * Librarian metadata a person types about one stored file. Keyed by content
 * hash rather than by image id: the same bytes are attached once per note, and
 * detaching an image prunes those rows.
 */
export type MediaMetadata = {
  contentHash: string;
  name: string;
  alt: string;
  folder?: string;
  updatedAt: number;
};

export type NotePropertyColor =
  | "gray"
  | "stone"
  | "amber"
  | "green"
  | "blue"
  | "teal"
  | "rose"
  | "red";

export type NotePropertyOption = {
  id: string;
  label: string;
  color: NotePropertyColor;
};

type VersionedPropertyValue = { valueVersion: 1 };

export type NotePropertyValue = VersionedPropertyValue &
  (
    | { type: "text"; value: string }
    | { type: "number"; value: number | null }
    | { type: "date"; value: string }
    | { type: "select"; value: string | null }
    | { type: "multi-select"; value: string[] }
    | { type: "person"; value: string[] }
    | { type: "url"; value: string }
    | { type: "checkbox"; value: boolean }
    | { type: "rating"; value: number | null }
    | { type: "location"; value: string }
    | { type: "email"; value: string }
    | { type: "phone"; value: string }
  );

export type NotePropertyField = {
  id: string;
  name: string;
  value: NotePropertyValue;
  options: NotePropertyOption[];
  position: number;
};

export type NoteProperty = NotePropertyField & {
  noteId: string;
};

export type NotePropertyTemplate = {
  id: string;
  name: string;
  position: number;
  properties: NotePropertyField[];
};

export type TaskStatus = "todo" | "in_progress" | "done";

export type TaskPriority = "urgent" | "high" | "medium" | "low";

export type TaskSource = {
  noteId: string;
  blockId: string;
};

/** When a task with a due date notifies on that day, in local time (`HH:MM`). */
export type TaskReminder = {
  enabled: boolean;
  time: string;
};

export type WorkspaceTask = {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  description: string;
  tagIds: string[];
  assigneeIds: string[];
  source: TaskSource | null;
  detachedAt: number | null;
  /** Absent on an update leaves the stored reminder unchanged. */
  reminder?: TaskReminder | null;
  createdAt: number;
  updatedAt: number;
};

export type AnnotationStatus = "open" | "resolved";

export type AnnotationComment = {
  id: string;
  bodyMarkdown: string;
  authorId?: string | null;
  createdAt: number;
  updatedAt: number;
};

export type WorkspaceAnnotation = {
  id: string;
  noteId: string;
  status: AnnotationStatus;
  anchorText: string;
  createdAt: number;
  resolvedAt?: number | null;
  comments: AnnotationComment[];
};

export type TaskSourceDocument = {
  noteId: string;
  documentJson: unknown;
  markdown: string;
  wordCount: number;
  expectedRevision: number;
};

export type PromptInputShape = "selection" | "note" | "freeform";

export type PromptParameters = {
  temperatureMillis: number | null;
  maxOutputBytes: number;
};

export type WorkspacePrompt = {
  id: string;
  name: string;
  systemPrompt: string;
  inputShape: PromptInputShape;
  parameters: PromptParameters;
  builtInId: string | null;
  createdAt: number;
  updatedAt: number;
};

export type WorkspaceSnapshot = {
  protocolVersion: number;
  activeNoteId: string | null;
  nodes: WorkspaceNode[];
  documents: WorkspaceDocument[];
  historyHeaders: HistoryHeader[];
  settings: WorkspaceSettings;
  tags: {
    id: string;
    name: string;
    color: string | null;
    createdAt: number;
    updatedAt: number;
    createdIn: string | null;
  }[];
  people: {
    id: string;
    name: string;
    initials: string | null;
    color: string | null;
    note: string | null;
    createdAt: number;
    updatedAt: number;
    createdIn: string | null;
  }[];
  references: {
    noteId: string;
    targets: { kind: "tag" | "person" | "note"; targetId: string }[];
  }[];
  images?: WorkspaceImage[];
  mediaMetadata?: MediaMetadata[];
  properties?: NoteProperty[];
  propertyTemplates?: NotePropertyTemplate[];
  tasks?: WorkspaceTask[];
  prompts?: WorkspacePrompt[];
  annotations?: WorkspaceAnnotation[];
  importReceipts?: ProviderImportReceipt[];
  syncCapability?: SyncCapabilityView;
  calendars?: CalendarRecord[];
  calendarReferences?: CalendarReference[];
};

/** Whether this workspace may write operations a later capability needs. */
export type NewOperationGate = "open" | "locked_older_devices" | "locked_unknown";

/** What this device reads and what its peers report, from the sync core. */
export type SyncCapabilityView = {
  viewVersion: number;
  ownCapability: number;
  lowestPeerCapability: number | null;
  peerCapabilityAt: number | null;
  pauseAcceptedAt: number | null;
  /** Received operations this build keeps for a later one. */
  deferred: number;
  /** Set while a checkpoint from a later release is held in part. */
  archiveIncomplete: number | null;
  newOperations: NewOperationGate;
};

export type ProviderImportReceipt = {
  provider: string;
  sourceKey: string;
  sourcePath: string;
  noteId: string;
  importedAt: number;
  openedFile?: OpenedFileState | null;
};

export type OpenedFileState = {
  formatId: string;
  fileHash: string;
  noteHash: string;
};

export type WorkspaceArchive = {
  archiveVersion: number;
  protocolVersion: number;
  exportedAt: number;
  activeNoteId: string | null;
  nodes: WorkspaceNode[];
  documents: WorkspaceDocument[];
  settings: WorkspaceSettings;
  tags?: WorkspaceSnapshot["tags"];
  people?: WorkspaceSnapshot["people"];
  properties?: NoteProperty[];
  propertyTemplates?: NotePropertyTemplate[];
  tasks?: WorkspaceTask[];
  prompts?: WorkspacePrompt[];
  annotations?: WorkspaceAnnotation[];
};

export type NodePosition =
  | { type: "first" }
  | { type: "last" }
  | { type: "before"; anchorId: string }
  | { type: "after"; anchorId: string };

export type NodePlacement = {
  parentId: string | null;
  position: NodePosition;
};

export type WorkspaceOperation =
  | {
      type: "create_tag";
      tag: {
        id: string;
        name: string;
        color: string | null;
        createdAt: number;
        updatedAt: number;
        createdIn: string | null;
      };
    }
  | { type: "rename_tag"; id: string; name: string }
  | { type: "recolor_tag"; id: string; color: string | null }
  | { type: "delete_tag"; id: string }
  | {
      type: "create_person";
      person: {
        id: string;
        name: string;
        initials: string | null;
        color: string | null;
        note: string | null;
        createdAt: number;
        updatedAt: number;
        createdIn: string | null;
      };
    }
  | { type: "rename_person"; id: string; name: string }
  | { type: "recolor_person"; id: string; color: string | null }
  | { type: "delete_person"; id: string }
  | {
      type: "create_folder";
      id: string;
      title: string;
      placement: NodePlacement;
      at: number;
    }
  | {
      type: "create_note";
      id: string;
      title: string;
      placement: NodePlacement;
      documentJson: unknown;
      markdown: string;
      at: number;
    }
  | { type: "rename_node"; id: string; title: string; at: number }
  | { type: "set_note_cover"; noteId: string; imageId: string | null; at: number }
  | {
      type: "set_note_cover_gradient";
      noteId: string;
      gradient: string | null;
      at: number;
    }
  | { type: "set_note_cover_full_width"; noteId: string; fullWidth: boolean; at: number }
  | {
      type: "set_note_cover_transform";
      noteId: string;
      positionX: number;
      positionY: number;
      zoom: number;
      at: number;
    }
  | { type: "move_node"; id: string; placement: NodePlacement; at: number }
  | { type: "set_node_pinned"; id: string; pinned: boolean; at: number }
  | { type: "set_node_locked"; id: string; locked: boolean; at: number }
  | {
      type: "save_document";
      noteId: string;
      documentJson: unknown;
      markdown: string;
      wordCount: number;
      expectedRevision: number;
      at: number;
    }
  | { type: "trash_subtree"; rootId: string; at: number }
  | {
      type: "restore_subtree";
      rootId: string;
      placement: NodePlacement;
      at: number;
    }
  | { type: "purge_subtree"; rootId: string; trashedBefore: number }
  | { type: "set_active_note"; noteId: string | null }
  | { type: "update_settings"; settings: WorkspaceSettings }
  | { type: "set_math_macros"; macros: { [name: string]: string } }
  | { type: "set_database_view"; folderId: string | null; view: DatabaseView | null }
  | { type: "attach_image"; image: WorkspaceImage }
  | { type: "set_media_metadata"; metadata: MediaMetadata }
  | { type: "set_note_property"; property: NoteProperty; at: number }
  | { type: "remove_note_property"; noteId: string; propertyId: string; at: number }
  | {
      type: "reorder_note_properties";
      noteId: string;
      orderedPropertyIds: string[];
      at: number;
    }
  | { type: "set_note_property_template"; template: NotePropertyTemplate }
  | { type: "delete_note_property_template"; templateId: string }
  | { type: "reorder_note_property_templates"; orderedTemplateIds: string[] }
  | { type: "record_provider_import"; receipt: ProviderImportReceipt }
  | { type: "create_task"; task: WorkspaceTask }
  | { type: "update_task"; task: WorkspaceTask; document: TaskSourceDocument | null }
  | { type: "delete_task"; id: string; document: TaskSourceDocument | null; at: number }
  | { type: "detach_task"; id: string; document: TaskSourceDocument | null; at: number }
  | { type: "promote_checklist_task"; task: WorkspaceTask; document: TaskSourceDocument }
  | { type: "create_annotation"; annotation: WorkspaceAnnotation }
  | { type: "add_annotation_comment"; annotationId: string; comment: AnnotationComment }
  | {
      type: "update_annotation_comment";
      annotationId: string;
      commentId: string;
      bodyMarkdown: string;
      updatedAt: number;
    }
  | { type: "delete_annotation_comment"; annotationId: string; commentId: string }
  | { type: "resolve_annotation"; id: string; at: number }
  | { type: "reopen_annotation"; id: string }
  | { type: "delete_annotation"; id: string }
  | { type: "set_prompt"; prompt: WorkspacePrompt }
  | { type: "delete_prompt"; id: string }
  | { type: "create_calendar"; calendar: WorkspaceCalendar }
  | { type: "update_calendar"; id: string; change: CalendarChange; at: number }
  | { type: "delete_calendar"; id: string; at: number }
  | { type: "create_calendar_event"; event: CalendarEvent }
  | { type: "import_calendar_events"; calendarId: string; events: CalendarEvent[] }
  | { type: "update_calendar_event"; id: string; change: CalendarEventChange; at: number }
  | { type: "delete_calendar_event"; id: string; at: number }
  | {
      type: "split_calendar_series";
      id: string;
      head: CalendarEventTime;
      tail: CalendarEvent;
      moved: string[];
      at: number;
    };

export type CalendarColor =
  | "gray"
  | "red"
  | "orange"
  | "amber"
  | "green"
  | "teal"
  | "blue"
  | "purple"
  | "pink";

export type DateKeyText = string;
export type LocalDateTimeText = string;

export type EventTime =
  | { kind: "date"; date: DateKeyText }
  | { kind: "floating"; local: LocalDateTimeText }
  | { kind: "zoned"; local: LocalDateTimeText; tz: string }
  | { kind: "utc"; local: LocalDateTimeText };

export type WorkspaceCalendar = {
  id: string;
  name: string;
  color: CalendarColor;
  defaultZone: string;
  defaultReminders: number[];
  createdAt: number;
  updatedAt: number;
};

export type CalendarRecord = {
  id: string;
  name: string;
  color: CalendarColor;
  kind: "local" | CalendarProvider;
  access: "owner" | "writer" | "reader";
  connectionId: string | null;
  remoteCalendarId: string | null;
  defaultZone: string;
  defaultReminders: number[];
  createdAt: number;
  updatedAt: number;
};

export type CalendarEventTime = {
  start: EventTime;
  end: EventTime;
  rrule: string | null;
  rdates: string[];
  exdates: string[];
};

export type CalendarEventDetails = {
  title: string;
  location: string;
  description: string;
  reminders: number[];
  transparency: "busy" | "free";
};

export type CalendarEventStatus = { status: "confirmed" | "tentative" | "cancelled" };

export type CalendarEventLink = { noteId: string | null; taskId: string | null };

export type CalendarEvent = {
  id: string;
  calendarId: string;
  uid: string;
  seriesId: string | null;
  originalStart: string | null;
  splitFrom: { seriesId: string; at: string } | null;
  time: CalendarEventTime;
  details: CalendarEventDetails;
  status: CalendarEventStatus;
  link: CalendarEventLink;
  createdAt: number;
  updatedAt: number;
};

/** One date of an event. `key` is the event id for a single event and `seriesId@originalStart` for a date of a series. */
export type EventOccurrence = {
  key: string;
  eventId: string;
  seriesId: string | null;
  calendarId: string;
  originalStart: string | null;
  start: EventTime;
  end: EventTime;
  startUtc: number;
  endUtc: number;
  title: string;
  location: string;
  description: string;
  status: CalendarEventStatus["status"];
  recurring: boolean;
  editable: boolean;
  noteId: string | null;
  taskId: string | null;
  /** Minutes before the start to remind. */
  reminders: number[];
};

export type CalendarProblem = {
  eventId: string;
  reason: "unsupported_rule" | "truncated" | "invalid" | "duplicate_split";
};

/** The occurrences that touch the days `from` to `to` (exclusive) in `zone`. */
export type CalendarRange = {
  from: DateKeyText;
  to: DateKeyText;
  zone: string;
  calendars: CalendarRecord[];
  occurrences: EventOccurrence[];
  problems: CalendarProblem[];
};

export type CalendarEventDetail = {
  event: CalendarEvent;
  overrides: CalendarEvent[];
  editable: boolean;
};

/** The service a connected calendar account lives at. */
export type CalendarProvider = "google" | "outlook" | "caldav" | "ics";

/** A connected calendar account on this device. */
export type CalendarConnection = {
  id: string;
  provider: CalendarProvider;
  account: string;
  createdAt: number;
  lastSyncedAt: number | null;
  lastError: string | null;
};

/** A calendar of a connected account, with the token of its last pull. */
export type MirrorCalendar = {
  id: string;
  connectionId: string;
  remoteId: string;
  name: string;
  color: CalendarColor;
  access: "owner" | "writer" | "reader";
  defaultZone: string;
  syncToken: string | null;
};

export type CalendarEventChange =
  | { group: "time"; time: CalendarEventTime }
  | { group: "details"; details: CalendarEventDetails }
  | { group: "status"; status: CalendarEventStatus }
  | { group: "link"; link: CalendarEventLink }
  | { group: "calendar"; calendarId: string };

export type CalendarChange =
  | { field: "name"; name: string }
  | { field: "color"; color: CalendarColor }
  | { field: "defaults"; zone: string; reminders: number[] };

export type CalendarReference = {
  sourceNoteId: string;
  kind: "day" | "event";
  targetId: string;
  occurrence: string;
};

export type WorkspaceOperationEnvelope = {
  protocolVersion: number;
  operation: WorkspaceOperation;
};

export function envelope(operation: WorkspaceOperation): WorkspaceOperationEnvelope {
  return { protocolVersion: WORKSPACE_PROTOCOL_VERSION, operation };
}

export type EntityRevision = {
  id: string;
  revision: number;
};

export type NodeRankChange = {
  id: string;
  parentId: string | null;
  rank: number;
};

export type OperationAck = {
  applied: number;
  revisions: EntityRevision[];
  rankChanges: NodeRankChange[];
};

export type SearchHit = {
  noteId: string;
  title: string;
  snippet: string;
  score: number;
};

/**
 * State of the rebuildable full-text projection; mirrors
 * `contracts/generated/search-index-status.schema.json`. `indexVersion` is `0`
 * for a workspace written before the projection was versioned.
 */
export type SearchIndexStatus = {
  indexVersion: number;
  currentVersion: number;
  indexedNotes: number;
  noteCount: number;
  needsRebuild: boolean;
};
