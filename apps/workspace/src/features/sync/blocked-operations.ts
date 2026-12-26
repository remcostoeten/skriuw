import { t } from "@/shared/i18n/translate";
import type { BlockedSyncOperation } from "@skriuw/renderer-core/bridge/port";

const OPERATION_LABELS: Record<string, string> = {
  get create_tag() {
    return t("settingsAccount.opCreateTag");
  },
  get rename_tag() {
    return t("settingsAccount.opRenameTag");
  },
  get recolor_tag() {
    return t("settingsAccount.opRecolorTag");
  },
  get delete_tag() {
    return t("settingsAccount.opDeleteTag");
  },
  get create_person() {
    return t("settingsAccount.opCreatePerson");
  },
  get rename_person() {
    return t("settingsAccount.opRenamePerson");
  },
  get recolor_person() {
    return t("settingsAccount.opRecolorPerson");
  },
  get delete_person() {
    return t("settingsAccount.opDeletePerson");
  },
  get create_folder() {
    return t("settingsAccount.opCreateFolder");
  },
  get create_note() {
    return t("settingsAccount.opCreateNote");
  },
  get rename_node() {
    return t("settingsAccount.opRename");
  },
  get set_note_cover() {
    return t("settingsAccount.opCover");
  },
  get set_note_cover_gradient() {
    return t("settingsAccount.opCoverGradient");
  },
  get set_note_cover_full_width() {
    return t("settingsAccount.opCoverLayout");
  },
  get set_note_cover_transform() {
    return t("settingsAccount.opCoverAdjust");
  },
  get move_node() {
    return t("settingsAccount.opMove");
  },
  get set_node_pinned() {
    return t("settingsAccount.opPin");
  },
  get save_document() {
    return t("settingsAccount.opEditNote");
  },
  get trash_subtree() {
    return t("settingsAccount.opTrash");
  },
  get restore_subtree() {
    return t("settingsAccount.opRestore");
  },
  get purge_subtree() {
    return t("settingsAccount.opPurge");
  },
  get attach_image() {
    return t("settingsAccount.opAttachImage");
  },
  get set_media_metadata() {
    return t("settingsAccount.opRenameMedia");
  },
  get set_note_property() {
    return t("settingsAccount.opSetProperty");
  },
  get remove_note_property() {
    return t("settingsAccount.opRemoveProperty");
  },
  get reorder_note_properties() {
    return t("settingsAccount.opReorderProperties");
  },
  get set_note_property_template() {
    return t("settingsAccount.opSetTemplate");
  },
  get delete_note_property_template() {
    return t("settingsAccount.opDeleteTemplate");
  },
  get reorder_note_property_templates() {
    return t("settingsAccount.opReorderTemplates");
  },
  get set_database_view() {
    return t("settingsAccount.opDatabaseLayout");
  },
  get create_calendar() {
    return t("settingsAccount.opCreateCalendar");
  },
  get update_calendar() {
    return t("settingsAccount.opUpdateCalendar");
  },
  get delete_calendar() {
    return t("settingsAccount.opDeleteCalendar");
  },
  get create_calendar_event() {
    return t("settingsAccount.opCreateEvent");
  },
  get import_calendar_events() {
    return t("settingsAccount.opImportEvents");
  },
  get update_calendar_event() {
    return t("settingsAccount.opUpdateEvent");
  },
  get delete_calendar_event() {
    return t("settingsAccount.opDeleteEvent");
  },
  get split_calendar_series() {
    return t("settingsAccount.opSplitSeries");
  },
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
      return t("settingsAccount.causeImageMissing");
    case "operation_too_large":
      return t("settingsAccount.causeTooLarge");
    case "unsupported_operation":
      return t("settingsAccount.causeUnsupported");
    case "restored_backup":
      return t("settingsAccount.causeRestored");
    default:
      return t("settingsAccount.causeRejected");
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
      return t("settingsAccount.stateFull");
    case "authorization_denied":
      return t("settingsAccount.stateDenied");
    case "push_conflict":
      return t("settingsAccount.stateConflict");
    case "protocol_mismatch":
      return t("settingsAccount.stateProtocol");
    case "rejected_acknowledgement":
      return t("settingsAccount.stateReceipt");
    case "rejected_checkpoint":
      return t("settingsAccount.stateCheckpoint");
    case "storage_failure":
      return t("settingsAccount.stateStorage");
    case "encryption_key_required":
      return t("settingsAccount.stateNoKey");
    case "encryption_downgrade_refused":
      return t("settingsAccount.statePlaintext");
    case "sealed_content_unreadable":
      return t("settingsAccount.stateWrongKey");
    case "server_too_old":
      return t("settingsAccount.stateOldServer");
    default:
      return t("settingsAccount.stateBlocked");
  }
}
