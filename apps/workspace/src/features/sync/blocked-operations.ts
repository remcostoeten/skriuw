import type { BlockedSyncOperation } from "@skriuw/renderer-core/bridge/port";

const OPERATION_LABELS: Record<string, string> = {
  create_tag: "Create tag",
  rename_tag: "Rename tag",
  recolor_tag: "Recolor tag",
  delete_tag: "Delete tag",
  create_person: "Create person",
  rename_person: "Rename person",
  recolor_person: "Recolor person",
  delete_person: "Delete person",
  create_folder: "Create folder",
  create_note: "Create note",
  rename_node: "Rename",
  set_note_cover: "Change note cover",
  set_note_cover_gradient: "Change note cover gradient",
  set_note_cover_full_width: "Change note cover layout",
  set_note_cover_transform: "Adjust note cover",
  move_node: "Move",
  set_node_pinned: "Pin or unpin",
  save_document: "Edit note",
  trash_subtree: "Move to trash",
  restore_subtree: "Restore from trash",
  purge_subtree: "Delete permanently",
  attach_image: "Attach image",
  set_media_metadata: "Rename media",
  set_note_property: "Change note property",
  remove_note_property: "Remove note property",
  reorder_note_properties: "Reorder note properties",
  set_note_property_template: "Change property template",
  delete_note_property_template: "Delete property template",
  reorder_note_property_templates: "Reorder property templates",
  set_database_view: "Change database layout",
  create_calendar: "Create calendar",
  update_calendar: "Change calendar",
  delete_calendar: "Delete calendar",
  create_calendar_event: "Create event",
  import_calendar_events: "Import events",
  update_calendar_event: "Change event",
  delete_calendar_event: "Delete event",
  split_calendar_series: "Split repeating event",
};

/** Human label for one blocked change: the action plus the note it touches. */
export function blockedItemLabel(
  item: Pick<BlockedSyncOperation, "operationType" | "targetTitle" | "targetId">,
): string {
  const operation = OPERATION_LABELS[item.operationType] ?? item.operationType.replaceAll("_", " ");
  if (item.targetTitle) return `${operation}: ${item.targetTitle}`;
  if (item.targetId) return `${operation}: ${item.targetId}`;
  return operation;
}

/** Human explanation of why one queued change cannot upload. */
export function blockedCauseText(reasonCode: string): string {
  switch (reasonCode) {
    case "asset_content_missing":
      return "The image for this change is not on this device yet. It uploads automatically when the image arrives, or you can retry now.";
    case "operation_too_large":
      return "This change is too large for the current sync protocol, so it can only be discarded.";
    case "unsupported_operation":
      return "This change is not supported by the current sync protocol, so it can only be discarded.";
    case "restored_backup":
      return "Waiting from a restored backup.";
    default:
      return "The server rejected this change.";
  }
}

/** Whether retrying can ever succeed for this cause. */
export function blockedItemRetryable(reasonCode: string): boolean {
  return reasonCode !== "operation_too_large" && reasonCode !== "unsupported_operation";
}

/** Human explanation of a whole-queue blocked sync state. */
export function blockedStateText(reason: string): string {
  switch (reason) {
    case "quota_exceeded":
      return "Cloud storage for this workspace is full. Your changes are safe on this device, and sync retries on its own.";
    case "authorization_denied":
      return "The cloud denied this workspace access. Check the blocked changes below, then retry sync.";
    case "push_conflict":
      return "The cloud received a conflicting upload from another device. Retry sync to reconcile.";
    case "protocol_mismatch":
      return "This app version and the cloud use different sync protocols. Update Skriuw, then retry sync.";
    case "rejected_acknowledgement":
      return "The cloud rejected the last upload receipt. Retry sync. Blocked changes are listed below.";
    case "rejected_checkpoint":
      return "The cloud rejected the workspace checkpoint. Retry sync. Blocked changes are listed below.";
    case "storage_failure":
      return "The local sync queue hit a storage failure. Retry sync. If it keeps failing, check the Data section.";
    case "encryption_key_required":
      return "This workspace is encrypted and this device has no key. Enter its recovery code in the encryption settings above.";
    case "encryption_downgrade_refused":
      return "The cloud returned unencrypted content for this encrypted workspace, and Skriuw refused it. Nothing was applied. Contact support if this keeps happening.";
    case "sealed_content_unreadable":
      return "The encrypted cloud copy could not be opened with this device's recovery code. Check the code. If it is correct, the cloud copy may have been altered.";
    case "server_too_old":
      return "The Skriuw cloud server is older than this app and cannot confirm this workspace's encryption key. Nothing was uploaded. Sync resumes when the server is updated.";
    default:
      return "Sync stopped because the server rejected a local change. Blocked changes are listed below.";
  }
}
