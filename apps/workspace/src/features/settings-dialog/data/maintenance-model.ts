import { t } from "@/shared/i18n/translate";
import type { ArchiveExportReport, ArchiveImportReport } from "@/platform/ports/archive";
import type {
  BackupRotationReport,
  DatabaseSwapReport,
  RecoveryInventory,
} from "@/platform/runtime/commands";

export type MaintenanceKind = "export" | "import" | "backup" | "restore" | "relocate";

export type MaintenanceConfirmation =
  | { kind: "import"; archivePath: string }
  | { kind: "restore"; artifactFileName: string; createdAt: number }
  | { kind: "relocate"; targetDir: string };

export type MaintenancePhase =
  | { phase: "idle" }
  | { phase: "confirming"; confirmation: MaintenanceConfirmation }
  | { phase: "running"; kind: MaintenanceKind; cancelRequested: boolean }
  | { phase: "success"; kind: MaintenanceKind; detail: string }
  | { phase: "cancelled"; kind: MaintenanceKind }
  | { phase: "notDue"; nextDueAt: number }
  | { phase: "error"; kind: MaintenanceKind; message: string };

export const IDLE_MAINTENANCE: MaintenancePhase = { phase: "idle" };

export function isMaintenanceBusy(state: MaintenancePhase): boolean {
  return state.phase === "running" || state.phase === "confirming";
}

/**
 * The operation a phase reports on, so feedback can render next to the row
 * that started it instead of in one shared slot at the end of the section.
 */
export function maintenanceKind(state: MaintenancePhase): MaintenanceKind | null {
  switch (state.phase) {
    case "running":
    case "success":
    case "cancelled":
    case "error":
      return state.kind;
    case "notDue":
      return "backup";
    default:
      return null;
  }
}

export function beginOperation(
  state: MaintenancePhase,
  kind: MaintenanceKind,
): MaintenancePhase | null {
  if (isMaintenanceBusy(state)) {
    return null;
  }
  return { phase: "running", kind, cancelRequested: false };
}

export function requestConfirmation(
  state: MaintenancePhase,
  confirmation: MaintenanceConfirmation,
): MaintenancePhase | null {
  if (isMaintenanceBusy(state)) {
    return null;
  }
  return { phase: "confirming", confirmation };
}

export function confirmOperation(state: MaintenancePhase): MaintenancePhase | null {
  if (state.phase !== "confirming") {
    return null;
  }
  return { phase: "running", kind: state.confirmation.kind, cancelRequested: false };
}

export function dismissConfirmation(state: MaintenancePhase): MaintenancePhase {
  return state.phase === "confirming" ? IDLE_MAINTENANCE : state;
}

export function requestCancel(state: MaintenancePhase): MaintenancePhase {
  if (state.phase !== "running") {
    return state;
  }
  return { ...state, cancelRequested: true };
}

export function completeOperation(state: MaintenancePhase, detail: string): MaintenancePhase {
  if (state.phase !== "running") {
    return state;
  }
  return { phase: "success", kind: state.kind, detail };
}

export function failOperation(state: MaintenancePhase, message: string): MaintenancePhase {
  if (state.phase !== "running") {
    return state;
  }
  if (state.cancelRequested) {
    return { phase: "cancelled", kind: state.kind };
  }
  return { phase: "error", kind: state.kind, message };
}

export function backupNotDue(state: MaintenancePhase, nextDueAt: number): MaintenancePhase {
  if (state.phase !== "running") {
    return state;
  }
  return { phase: "notDue", nextDueAt };
}

export function describeExportReport(report: ArchiveExportReport): string {
  return t("settingsData.exportReport", {
    nodes: report.nodes,
    documents: report.documents,
    images: report.images,
    fileName: report.fileName,
  });
}

export function describeImportReport(report: ArchiveImportReport): string {
  return t("settingsData.importReport", {
    nodes: report.nodes,
    documents: report.documents,
    images: report.images,
    backupName: report.safetyBackupFileName,
  });
}

export function describeBackupReport(
  report: BackupRotationReport,
): { created: true; detail: string } | { created: false; nextDueAt: number } {
  if (report.status === "created") {
    const pruned =
      report.pruned > 0 ? t("settingsData.prunedBackups", { pruned: report.pruned }) : "";
    return {
      created: true,
      detail: t("settingsData.backupWritten", {
        fileName: report.artifactFileName ?? t("settingsData.unnamedBackup"),
        pruned,
      }),
    };
  }
  return { created: false, nextDueAt: report.nextDueAt ?? 0 };
}

export function describeSwapReport(report: DatabaseSwapReport): {
  restored: boolean;
  detail: string;
} {
  if (report.status === "replaced") {
    const rollback = report.rollbackFileName
      ? t("settingsData.replacedKept", { fileName: report.rollbackFileName })
      : "";
    return { restored: true, detail: t("settingsData.backupRestored", { rollback }) };
  }
  const failure = report.failure ? ` ${report.failure}.` : "";
  return {
    restored: false,
    detail: t("settingsData.restoreVerifyFailed", { failure }),
  };
}

export function confirmationCopy(confirmation: MaintenanceConfirmation): {
  title: string;
  body: string;
  confirmLabel: string;
} {
  if (confirmation.kind === "import") {
    return {
      title: t("settingsData.replaceWorkspaceFromArchive"),
      body: t("settingsData.importingReplacesEveryNoteFolderAnd"),
      confirmLabel: t("settingsData.replaceWorkspace"),
    };
  }
  if (confirmation.kind === "relocate") {
    return {
      title: t("settingsData.moveWorkspaceStorage"),
      body: t("settingsData.relocateBody", { targetDir: confirmation.targetDir }),
      confirmLabel: t("settingsData.moveAndRestart"),
    };
  }
  return {
    title: t("settingsData.restoreBackup"),
    body: t("settingsData.restoreBody", { fileName: confirmation.artifactFileName }),
    confirmLabel: t("settingsData.restoreBackup"),
  };
}

export type BackupListEntry = {
  fileName: string;
  createdAt: number;
  sizeBytes: number;
  verified: boolean;
};

export type RecoveryViewModel = {
  backups: BackupListEntry[];
  rollbacks: BackupListEntry[];
  empty: boolean;
};

export function projectRecoveryInventory(inventory: RecoveryInventory): RecoveryViewModel {
  const backups = (inventory.manifest?.artifacts ?? [])
    .map((artifact) => ({
      fileName: artifact.filename,
      createdAt: artifact.createdAt,
      sizeBytes: artifact.sizeBytes,
      verified: artifact.verified,
    }))
    .sort((left, right) => right.createdAt - left.createdAt);
  const rollbacks = inventory.rollbacks.map((rollback) => ({
    fileName: rollback.fileName,
    createdAt: rollback.createdAt,
    sizeBytes: rollback.sizeBytes,
    verified: true,
  }));
  return {
    backups,
    rollbacks,
    empty: backups.length === 0 && rollbacks.length === 0,
  };
}
