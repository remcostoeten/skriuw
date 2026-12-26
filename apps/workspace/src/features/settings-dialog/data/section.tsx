import { localDateFormat } from "@/shared/i18n/format";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  cancelWorkspaceMaintenance,
  clearAllData,
  createWorkspaceBackup,
  exportWorkspaceArchive,
  importWorkspaceArchive,
  listWorkspaceRecovery,
  pickDirectory,
  relocateWorkspaceStorage,
  restoreWorkspaceBackup,
  revealWorkspaceStorage,
  pickImportFile,
  workspaceStoragePath,
} from "@/platform/runtime/commands";
import { clearSkriuwLocalState } from "@/platform/browser/local-state";
import {
  importMarkdownIntoWorkspace,
  importProviderExportIntoWorkspace,
} from "@/features/transfer/actions";
import { DownloadIcon, FolderOpenIcon, UploadIcon } from "@/shared/icons/static";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { formatSizeBytes } from "@/shared/format/bytes";
import {
  IDLE_MAINTENANCE,
  backupNotDue,
  beginOperation,
  completeOperation,
  confirmOperation,
  confirmationCopy,
  describeBackupReport,
  describeExportReport,
  describeImportReport,
  describeSwapReport,
  dismissConfirmation,
  failOperation,
  isMaintenanceBusy,
  maintenanceKind,
  projectRecoveryInventory,
  requestCancel,
  requestConfirmation,
} from "@/features/settings-dialog/data/maintenance-model";
import type {
  BackupListEntry,
  MaintenanceKind,
  MaintenancePhase,
  RecoveryViewModel,
} from "@/features/settings-dialog/data/maintenance-model";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import {
  installOffered,
  promptInstall,
  subscribeInstallOffer,
} from "@/platform/browser/install-prompt";
import { noop } from "@skriuw/shared/helpers/noop";
import { cn } from "@skriuw/shared/helpers/cn";
import {
  SettingsGroup,
  SettingsRow,
  settingsButton,
  settingsInputRow,
  settingsRow,
  settingsButtonDanger,
  settingsRowDetail,
  settingsRowLabel,
  settingsSection,
  settingsSubheading,
} from "@/shared/ui/settings-controls";
import { EmptyNotesRow } from "@/features/settings-dialog/data/empty-notes-row";
import { ImageTextRow } from "@/features/settings-dialog/data/image-text-row";
import { useEditableSettings } from "@/features/settings/use-editable-settings";
import type { SectionProps } from "@/features/settings-dialog/sections";
import { Select } from "@/shared/ui/select";
import { REMOTE_IMPORT_IMAGE_OPTIONS } from "@/features/settings/settings-model";

const maintenanceTimeFormatter = localDateFormat({
  dateStyle: "medium",
  timeStyle: "short",
});

const RUNNING_LABELS: Record<MaintenanceKind, string> = {
  get export() {
    return t("settingsData.exportingArchive");
  },
  get import() {
    return t("settingsData.importingArchive");
  },
  get backup() {
    return t("settingsData.backingUp");
  },
  get restore() {
    return t("settingsData.restoringBackup");
  },
  get relocate() {
    return t("settingsData.movingWorkspace");
  },
};

export function DataSection({ store }: SectionProps) {
  const t = useT();
  const browser = isBrowserRuntime();
  const { settings, change, changed } = useEditableSettings(store);
  const installable = useSyncExternalStore(subscribeInstallOffer, installOffered, () => false);
  const [storagePath, setStoragePath] = useState<string | null>(null);
  const [phase, setPhase] = useState<MaintenancePhase>(IDLE_MAINTENANCE);
  const [importPath, setImportPath] = useState("");
  const [inventory, setInventory] = useState<RecoveryViewModel | null>(null);
  const [inventoryFailed, setInventoryFailed] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const clearRequestedRef = useRef(false);
  const busy = isMaintenanceBusy(phase);

  function refreshInventory(): void {
    listWorkspaceRecovery()
      .then((report) => {
        if (mountedRef.current) {
          setInventory(projectRecoveryInventory(report));
          setInventoryFailed(false);
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setInventoryFailed(true);
        }
      });
  }

  useEffect(() => {
    mountedRef.current = true;
    if (!browser) {
      workspaceStoragePath()
        .then((path) => {
          if (mountedRef.current) {
            setStoragePath(path);
          }
        })
        .catch((error) => {
          console.error(t("settingsData.storagePathLookupRejected"), error);
        });
      refreshInventory();
    }
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function finish(update: (current: MaintenancePhase) => MaintenancePhase): void {
    if (mountedRef.current) {
      setPhase(update);
    }
  }

  function runExport(): void {
    const next = beginOperation(phase, "export");
    if (!next) {
      return;
    }
    setPhase(next);
    exportWorkspaceArchive()
      .then((report) => {
        finish((current) => completeOperation(current, describeExportReport(report)));
      })
      .catch((error) => {
        finish((current) => failOperation(current, String(error)));
      });
  }

  function runBackup(force: boolean): void {
    const next = beginOperation(phase, "backup");
    if (!next) {
      return;
    }
    setPhase(next);
    createWorkspaceBackup(force)
      .then((report) => {
        const outcome = describeBackupReport(report);
        finish((current) =>
          outcome.created
            ? completeOperation(current, outcome.detail)
            : backupNotDue(current, outcome.nextDueAt),
        );
        if (outcome.created) {
          refreshInventory();
        }
      })
      .catch((error) => {
        finish((current) => failOperation(current, String(error)));
      });
  }

  function runConfirmed(): void {
    if (phase.phase !== "confirming") {
      return;
    }
    const confirmation = phase.confirmation;
    const next = confirmOperation(phase);
    if (!next) {
      return;
    }
    setPhase(next);
    if (confirmation.kind === "import") {
      importWorkspaceArchive(confirmation.archivePath)
        .then((report) => {
          store.replaceFromSnapshot(report.snapshot, { keepNewerDocuments: false });
          finish((current) => completeOperation(current, describeImportReport(report)));
          setImportPath("");
          refreshInventory();
        })
        .catch((error) => {
          finish((current) => failOperation(current, String(error)));
        });
      return;
    }
    if (confirmation.kind === "relocate") {
      relocateWorkspaceStorage(confirmation.targetDir).catch((error) => {
        finish((current) => failOperation(current, String(error)));
      });
      return;
    }
    restoreWorkspaceBackup(confirmation.artifactFileName)
      .then((report) => {
        const outcome = describeSwapReport(report);
        store.replaceFromSnapshot(report.snapshot, { keepNewerDocuments: false });
        finish((current) =>
          outcome.restored
            ? completeOperation(current, outcome.detail)
            : failOperation(current, outcome.detail),
        );
        refreshInventory();
      })
      .catch((error) => {
        finish((current) => failOperation(current, String(error)));
      });
  }

  function chooseArchiveFile(): void {
    pickImportFile(t("settingsData.chooseAWorkspaceArchive"))
      .then((picked) => {
        if (picked && mountedRef.current) {
          setImportPath(picked);
        }
      })
      .catch((error) => {
        console.error(t("settingsData.archivePickRejected"), error);
      });
  }

  function chooseStorageLocation(): void {
    pickDirectory(t("settingsData.chooseANewStorageFolder"))
      .then((picked) => {
        if (!picked) {
          return;
        }
        const confirmation = requestConfirmation(phase, {
          kind: "relocate",
          targetDir: picked,
        });
        if (confirmation) {
          setPhase(confirmation);
        }
      })
      .catch((error) => {
        console.error(t("settingsData.storageFolderPickRejected"), error);
      });
  }

  function cancelRunning(): void {
    setPhase((current) => requestCancel(current));
    cancelWorkspaceMaintenance().catch(() => {
      noop();
    });
  }

  function runClearAllData(): void {
    if (clearRequestedRef.current) {
      return;
    }
    clearRequestedRef.current = true;
    setClearError(null);
    clearSkriuwLocalState();
    clearAllData().catch((error) => {
      clearRequestedRef.current = false;
      if (mountedRef.current) {
        setClearError(String(error));
      }
    });
  }

  const confirmation = phase.phase === "confirming" ? phase.confirmation : null;
  const copy = confirmation ? confirmationCopy(confirmation) : null;
  const running = phase.phase === "running" ? phase.kind : null;
  const exporting = running === "export";
  const backingUp = running === "backup";

  return (
    <section aria-label={t("settingsData.dataAndRecovery")} className={settingsSection}>
      <SettingsGroup
        id="storage"
        title={t("settingsData.storage")}
        keywords={t("settingsData.storageKeywords")}
      >
        {browser && (
          <SettingsRow
            label={t("settingsData.workspaceDatabase")}
            detail={t("settingsData.storedDurablyInThisBrowsersPrivate")}
          />
        )}
        {browser && installable && (
          <SettingsRow
            label={t("settingsData.installSkriuw")}
            detail={t("settingsData.addsSkriuwToYourHomeScreen")}
          >
            <button
              type="button"
              className={settingsButton}
              onClick={() => {
                void promptInstall();
              }}
            >
              <DownloadIcon size={15} />
              {t("settingsData.install")}
            </button>
          </SettingsRow>
        )}
        {!browser && (
          <SettingsRow
            label={t("settingsData.workspaceDatabase")}
            detail={
              <span className={settingsRowDetail}>{storagePath ?? t("settingsData.locating")}</span>
            }
          >
            <button
              type="button"
              className={settingsButton}
              onClick={() => {
                revealWorkspaceStorage().catch((error) => {
                  console.error(t("settingsData.revealStorageRejected"), error);
                });
              }}
            >
              <FolderOpenIcon size={15} />
              {t("settingsData.showInFileManager")}
            </button>
          </SettingsRow>
        )}
        {!browser && (
          <SettingsRow
            label={t("settingsData.moveWorkspace")}
            detail={t("settingsData.copiesTheDatabaseImagesHistoryAnd")}
          >
            <InlineConfirm
              className="shrink-0"
              confirmLabel={
                confirmation?.kind === "relocate" && copy
                  ? copy.confirmLabel
                  : t("settingsData.moveAndRestart")
              }
              message={confirmation?.kind === "relocate" && copy ? copy.body : null}
              messagePlacement="stacked"
              armed={confirmation?.kind === "relocate"}
              onArmedChange={(next) => {
                if (!next) {
                  setPhase((current) => dismissConfirmation(current));
                }
              }}
              onConfirm={runConfirmed}
              renderIdle={() => (
                <button
                  type="button"
                  className={settingsButton}
                  disabled={busy}
                  onClick={chooseStorageLocation}
                >
                  {t("settingsData.changeLocation")}
                </button>
              )}
            />
          </SettingsRow>
        )}
        <MaintenanceStatus
          phase={phase}
          kinds={["relocate"]}
          onCancel={cancelRunning}
          onForceBackup={() => runBackup(true)}
        />
      </SettingsGroup>
      <SettingsGroup
        id="transfer"
        title={t("settingsData.importExport")}
        keywords={t("settingsData.importKeywords")}
      >
        {!browser && (
          <>
            <SettingsRow
              label={t("settingsData.importNotesFromAFolder")}
              detail={t("settingsData.markdownTextObsidianVaultsExtractedNotion")}
            >
              <button
                type="button"
                className={settingsButton}
                disabled={busy}
                onClick={() => {
                  void importMarkdownIntoWorkspace(store);
                }}
              >
                <UploadIcon size={15} />
                {t("settingsData.chooseFolder")}
              </button>
            </SettingsRow>
            <SettingsRow
              label={t("settingsData.importAProviderExport")}
              detail={t("settingsData.zipEvernoteEnexJoplinGoogleKeep")}
            >
              <button
                type="button"
                className={settingsButton}
                disabled={busy}
                onClick={() => {
                  void importProviderExportIntoWorkspace(store);
                }}
              >
                <UploadIcon size={15} />
                {t("settingsData.chooseFile")}
              </button>
            </SettingsRow>
            <SettingsRow
              label={t("settingsData.remoteImagesInImports")}
              detail={t("settingsData.imagesThatMarkdownLinksFromThe")}
              changed={changed("remoteImportImages")}
              className={settingsInputRow}
            >
              <Select
                label={t("settingsData.remoteImagesInImports")}
                align="end"
                value={settings.remoteImportImages}
                options={REMOTE_IMPORT_IMAGE_OPTIONS}
                onChange={(value) => change("remoteImportImages", value)}
              />
            </SettingsRow>
          </>
        )}
        <SettingsRow
          label={t("settingsData.exportWorkspace")}
          detail={
            browser
              ? t("settingsData.downloadsAPortableJsonArchiveOf")
              : t("settingsData.writesAPortableJsonArchiveInto")
          }
        >
          <button
            type="button"
            className={settingsButton}
            disabled={busy}
            aria-busy={exporting}
            onClick={runExport}
          >
            {exporting ? t("settingsData.exporting") : t("settingsData.exportArchive")}
          </button>
        </SettingsRow>
        <MaintenanceStatus
          phase={phase}
          kinds={["export"]}
          onCancel={cancelRunning}
          onForceBackup={() => runBackup(true)}
        />
      </SettingsGroup>
      {!browser && (
        <SettingsGroup
          id="image-text"
          title={t("settingsData.search")}
          keywords={t("settingsData.searchKeywords")}
        >
          <ImageTextRow />
        </SettingsGroup>
      )}
      <SettingsGroup
        id="clean-up"
        title={t("settingsData.cleanUp")}
        keywords={t("settingsData.cleanUpKeywords")}
      >
        <EmptyNotesRow store={store} />
      </SettingsGroup>
      <SettingsGroup
        id="backups"
        title={t("settingsData.backupsRecovery")}
        keywords={t("settingsData.backupKeywords")}
      >
        {browser && (
          <p className={settingsRowDetail} role="note">
            {t("settingsData.verifiedScheduledBackupsRunInThe")}
          </p>
        )}
        {!browser && (
          <SettingsRow
            label={t("settingsData.scheduledBackups")}
            detail={t("settingsData.theDesktopAppTakesAVerified")}
          >
            <button
              type="button"
              className={settingsButton}
              disabled={busy}
              aria-busy={backingUp}
              onClick={() => runBackup(false)}
            >
              {backingUp ? t("settingsData.backingUp") : t("settingsData.backUpNow")}
            </button>
          </SettingsRow>
        )}
        <MaintenanceStatus
          phase={phase}
          kinds={["backup", "restore"]}
          onCancel={cancelRunning}
          onForceBackup={() => runBackup(true)}
        />
        {!browser && (
          <BackupInventory
            inventory={inventory}
            failed={inventoryFailed}
            busy={busy}
            onRetry={refreshInventory}
            onRestore={(entry) => {
              const next = requestConfirmation(phase, {
                kind: "restore",
                artifactFileName: entry.fileName,
                createdAt: entry.createdAt,
              });
              if (next) {
                setPhase(next);
              }
            }}
            restoringFileName={
              confirmation?.kind === "restore" ? confirmation.artifactFileName : null
            }
            restoreConfirmLabel={
              confirmation?.kind === "restore" && copy
                ? copy.confirmLabel
                : t("settingsData.restoreBackup")
            }
            restoreMessage={confirmation?.kind === "restore" && copy ? copy.body : null}
            onCancelRestore={() => setPhase((current) => dismissConfirmation(current))}
            onConfirmRestore={runConfirmed}
          />
        )}
      </SettingsGroup>
      <SettingsGroup
        id="danger"
        title={t("settingsData.dangerZone")}
        tone="danger"
        keywords={t("settingsData.dangerKeywords")}
      >
        <SettingsRow
          label={t("settingsData.replaceWorkspaceFromArchive")}
          detail={
            <>
              {t("settingsData.replacesEveryNoteInThisWorkspace")}
              {browser ? t("settingsData.aSafetyCopyOfTheCurrent") : ""}
            </>
          }
          notes={importPath !== "" ? <span className={settingsRowDetail}>{importPath}</span> : null}
          className={settingsInputRow}
        >
          <div className="flex shrink-0 items-center justify-end gap-2">
            <button
              type="button"
              className={settingsButton}
              disabled={busy}
              onClick={chooseArchiveFile}
            >
              {t("settingsData.chooseArchive")}
            </button>
            <InlineConfirm
              confirmLabel={
                confirmation?.kind === "import" && copy
                  ? copy.confirmLabel
                  : t("settingsData.replaceWorkspace")
              }
              message={confirmation?.kind === "import" && copy ? copy.body : null}
              messagePlacement="stacked"
              armed={confirmation?.kind === "import"}
              onArmedChange={(next) => {
                if (!next) {
                  setPhase((current) => dismissConfirmation(current));
                }
              }}
              onConfirm={runConfirmed}
              renderIdle={() => (
                <button
                  type="button"
                  className={cn(settingsButton, settingsButtonDanger)}
                  disabled={busy || importPath.trim() === ""}
                  onClick={() => {
                    const next = requestConfirmation(phase, {
                      kind: "import",
                      archivePath: importPath.trim(),
                    });
                    if (next) {
                      setPhase(next);
                    }
                  }}
                >
                  {t("settingsData.replaceEllipsis")}
                </button>
              )}
            />
          </div>
        </SettingsRow>
        <MaintenanceStatus
          phase={phase}
          kinds={["import"]}
          onCancel={cancelRunning}
          onForceBackup={() => runBackup(true)}
        />
        <SettingsRow
          label={t("settingsData.clearAllData")}
          detail={
            <>
              {browser
                ? t("settingsData.clearDetailBrowser")
                : t("settingsData.clearDetailDesktop")}
            </>
          }
          notes={
            clearError ? (
              <span className="text-[11px] text-destructive" role="alert">
                {t("settingsData.couldNotClearAllData")}
                {clearError}
              </span>
            ) : null
          }
          className={settingsInputRow}
        >
          <InlineConfirm
            className="shrink-0"
            confirmLabel={t("settingsData.deleteEverything")}
            message={t("settingsData.thisCannotBeUndoneExportAnything")}
            messagePlacement="stacked"
            onConfirm={runClearAllData}
            renderIdle={(arm) => (
              <button
                type="button"
                className={cn(settingsButton, settingsButtonDanger)}
                disabled={busy}
                onClick={arm}
              >
                {t("settingsData.clearAllData2")}
              </button>
            )}
          />
        </SettingsRow>
      </SettingsGroup>
    </section>
  );
}

const backupListClass = "mt-1 mb-2.5 list-none rounded-lg border border-theme-divider p-0";
const backupItemClass =
  "flex items-center justify-between gap-3 px-3 py-2.5 text-[13px] [&+&]:border-t [&+&]:border-theme-divider";
const backupToggleClass =
  "w-full cursor-pointer border-0 border-t border-theme-divider bg-transparent px-2.5 py-1.5 text-center text-[12px] text-theme-secondary transition-colors hover:text-foreground";

const BACKUP_PREVIEW_COUNT = 4;

type BackupInventoryProps = {
  inventory: RecoveryViewModel | null;
  failed: boolean;
  busy: boolean;
  onRetry: () => void;
  onRestore: (entry: BackupListEntry) => void;
  restoringFileName: string | null;
  restoreConfirmLabel: string;
  restoreMessage: string | null;
  onCancelRestore: () => void;
  onConfirmRestore: () => void;
};

function BackupInventory({
  inventory,
  failed,
  busy,
  onRetry,
  onRestore,
  restoringFileName,
  restoreConfirmLabel,
  restoreMessage,
  onCancelRestore,
  onConfirmRestore,
}: BackupInventoryProps) {
  const t = useT();
  const [showAllBackups, setShowAllBackups] = useState(false);
  if (failed) {
    return (
      <div className={cn(settingsRow, "text-destructive")} role="alert">
        <span className={settingsRowLabel}>{t("settingsData.backupsCouldNotBeListed")}</span>
        <button type="button" className={settingsButton} onClick={onRetry}>
          {t("settingsData.retry")}
        </button>
      </div>
    );
  }
  if (inventory === null) {
    return (
      <p className={cn(settingsRowDetail, "mt-1")} role="status">
        {t("settingsData.loadingBackups")}
      </p>
    );
  }
  if (inventory.empty) {
    return (
      <p className={settingsRowDetail} role="status">
        {t("settingsData.noBackupsYetUseBackUp")}
      </p>
    );
  }
  const armedBeyondPreview =
    restoringFileName !== null &&
    inventory.backups
      .slice(BACKUP_PREVIEW_COUNT)
      .some((entry) => entry.fileName === restoringFileName);
  const visibleBackups =
    showAllBackups || armedBeyondPreview
      ? inventory.backups
      : inventory.backups.slice(0, BACKUP_PREVIEW_COUNT);
  const hiddenCount = inventory.backups.length - BACKUP_PREVIEW_COUNT;
  return (
    <>
      <ul className={backupListClass} aria-label={t("settingsData.retainedBackups")}>
        {visibleBackups.map((entry) => (
          <li key={entry.fileName} className={backupItemClass}>
            <span className={settingsRowLabel}>
              {maintenanceTimeFormatter().format(new Date(entry.createdAt))}
              <span className={settingsRowDetail}>
                {entry.fileName} · {formatSizeBytes(entry.sizeBytes)}
                {entry.verified ? "" : t("settingsData.unverified")}
              </span>
            </span>
            <InlineConfirm
              size="sm"
              confirmLabel={restoreConfirmLabel}
              message={restoringFileName === entry.fileName ? restoreMessage : null}
              messagePlacement="stacked"
              armed={restoringFileName === entry.fileName}
              onArmedChange={(next) => {
                if (!next) {
                  onCancelRestore();
                }
              }}
              onConfirm={onConfirmRestore}
              renderIdle={() => (
                <button
                  type="button"
                  className={settingsButton}
                  disabled={busy}
                  onClick={() => onRestore(entry)}
                >
                  {t("settingsData.restoreEllipsis")}
                </button>
              )}
            />
          </li>
        ))}
        {hiddenCount > 0 && (
          <li>
            <button
              type="button"
              className={backupToggleClass}
              aria-expanded={showAllBackups}
              onClick={() => setShowAllBackups((current) => !current)}
            >
              {showAllBackups
                ? t("settingsData.showFewer")
                : t("settingsData.showMoreBackups", { count: hiddenCount })}
            </button>
          </li>
        )}
      </ul>
      {inventory.rollbacks.length > 0 && (
        <>
          <p className={settingsSubheading}>{t("settingsData.keptAfterRestores")}</p>
          <ul className={backupListClass} aria-label={t("settingsData.rollbackDatabases")}>
            {inventory.rollbacks.map((entry) => (
              <li key={entry.fileName} className={backupItemClass}>
                <span className={settingsRowLabel}>
                  {maintenanceTimeFormatter().format(new Date(entry.createdAt))}
                  <span className={settingsRowDetail}>
                    {entry.fileName} · {formatSizeBytes(entry.sizeBytes)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

const maintenanceStatusClass =
  "my-2 flex items-center justify-between gap-3 rounded-lg border border-theme-divider bg-theme-deep px-3 py-2.5 text-xs text-theme-secondary";

type MaintenanceStatusProps = {
  phase: MaintenancePhase;
  kinds: readonly MaintenanceKind[];
  onCancel: () => void;
  onForceBackup: () => void;
};

function MaintenanceStatus({ phase, kinds, onCancel, onForceBackup }: MaintenanceStatusProps) {
  const t = useT();
  const kind = maintenanceKind(phase);
  if (kind === null || !kinds.includes(kind)) {
    return null;
  }
  if (phase.phase === "running") {
    return (
      <div className={maintenanceStatusClass} role="status">
        <span>{RUNNING_LABELS[phase.kind]}</span>
        <button
          type="button"
          className={settingsButton}
          disabled={phase.cancelRequested}
          onClick={onCancel}
        >
          {phase.cancelRequested ? t("settingsData.cancelling") : t("common.cancel")}
        </button>
      </div>
    );
  }
  if (phase.phase === "success") {
    return (
      <p className={cn(maintenanceStatusClass, "text-foreground")} role="status">
        {phase.detail}
      </p>
    );
  }
  if (phase.phase === "cancelled") {
    return (
      <p className={maintenanceStatusClass} role="status">
        {RUNNING_LABELS[phase.kind].replace("…", "")}
        {t("settingsData.wasCancelledNothingChanged")}
      </p>
    );
  }
  if (phase.phase === "notDue") {
    return (
      <div className={maintenanceStatusClass} role="status">
        <span>
          {t("settingsData.backupNotDueYetNextScheduled")}{" "}
          {maintenanceTimeFormatter().format(new Date(phase.nextDueAt))}.
        </span>
        <button type="button" className={settingsButton} onClick={onForceBackup}>
          {t("settingsData.backUpAnyway")}
        </button>
      </div>
    );
  }
  if (phase.phase === "error") {
    return (
      <p
        className={cn(maintenanceStatusClass, "border-destructive/50 text-destructive")}
        role="alert"
      >
        {phase.message}
      </p>
    );
  }
  return null;
}
