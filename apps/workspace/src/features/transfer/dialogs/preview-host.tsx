import { useT } from "@/shared/i18n/use-t";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Checkbox } from "@/shared/ui/checkbox";
import { Dialog } from "@/shared/ui/dialog";
import { Select } from "@/shared/ui/select";
import {
  registerImportPreviewListener,
  type ImportPreviewRequest,
  type ImportPreviewSelection,
} from "./preview-controller";
import type { ImportDuplicateMode } from "@/features/transfer/import/planning/bundle";
import { cn } from "@skriuw/shared/helpers/cn";
import { sectionLabelClass } from "@/shared/ui/section-header";

type ActiveRequest = ImportPreviewRequest & {
  resolve: (selection: ImportPreviewSelection | null) => void;
};

export function ImportPreviewHost() {
  const t = useT();
  const [request, setRequest] = useState<ActiveRequest | null>(null);
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [destinationFolderId, setDestinationFolderId] = useState<string | null>(null);
  const [duplicateMode, setDuplicateMode] = useState<ImportDuplicateMode>("skip");
  const [recordSource, setRecordSource] = useState(true);
  const [groupIntoSourceFolder, setGroupIntoSourceFolder] = useState(false);
  const [groupByYear, setGroupByYear] = useState(false);
  const requestRef = useRef<ActiveRequest | null>(null);

  useEffect(() => {
    const unregister = registerImportPreviewListener((next) => {
      requestRef.current?.resolve(null);
      requestRef.current = next;
      setSelectedSourceId(next.detectedSourceId);
      setDestinationFolderId(next.initialDestinationFolderId ?? null);
      setDuplicateMode("skip");
      setRecordSource(true);
      setGroupIntoSourceFolder(false);
      setGroupByYear(false);
      setRequest(next);
    });
    return () => {
      unregister();
      requestRef.current?.resolve(null);
      requestRef.current = null;
    };
  }, []);

  if (!request) {
    return null;
  }
  const selectedSource =
    request.candidates.find((candidate) => candidate.sourceId === selectedSourceId) ??
    request.candidates[0];
  if (!selectedSource) {
    return null;
  }
  const selected = selectedSource.variants[duplicateMode];

  function finish(selection: ImportPreviewSelection | null): void {
    const current = requestRef.current;
    requestRef.current = null;
    setRequest(null);
    current?.resolve(selection);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          finish(null);
        }
      }}
      title={t("transfer.previewTitle")}
      className="w-[min(620px,calc(100vw-24px))]"
    >
      <div className="grid gap-4 px-4 py-3.5 text-[12px]">
        <div className="grid grid-cols-[116px_1fr] items-center gap-3">
          <span className="text-muted-foreground">{t("transfer.format")}</span>
          <Select
            label={t("transfer.format")}
            align="start"
            className="w-full"
            triggerClassName="h-8 w-full justify-between bg-background hover:bg-muted/40"
            value={selected.sourceId}
            onChange={setSelectedSourceId}
            options={request.candidates.map((candidate) => ({
              value: candidate.sourceId,
              label:
                candidate.sourceId === request.detectedSourceId
                  ? t("transfer.detectedSource", { source: candidate.sourceLabel })
                  : candidate.sourceLabel,
            }))}
          />
          <span className="text-muted-foreground">{t("transfer.destination")}</span>
          <Select
            label={t("transfer.destination")}
            align="start"
            className="w-full"
            triggerClassName="h-8 w-full justify-between bg-background hover:bg-muted/40"
            value={destinationFolderId ?? ""}
            onChange={(next) => setDestinationFolderId(next || null)}
            options={request.destinations.map((destination) => ({
              value: destination.id ?? "",
              label: destination.label,
            }))}
          />
          <span className="text-muted-foreground">{t("transfer.reimport")}</span>
          <Select
            label={t("transfer.reimport")}
            align="start"
            className="w-full"
            triggerClassName="h-8 w-full justify-between bg-background hover:bg-muted/40"
            value={duplicateMode}
            onChange={setDuplicateMode}
            options={[
              { value: "skip", label: t("transfer.skipPrevious") },
              { value: "update", label: t("transfer.updatePrevious") },
              { value: "copy", label: t("transfer.createCopies") },
            ]}
          />
          <span className="text-muted-foreground">{t("transfer.organize")}</span>
          <div className="grid gap-1.5">
            <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
              <Checkbox
                name="import-group-source-folder"
                checked={groupIntoSourceFolder}
                onChange={(event) => setGroupIntoSourceFolder(event.target.checked)}
              />
              <span>{t("transfer.placeInFolder", { source: selectedSource.sourceLabel })}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
              <Checkbox
                name="import-group-by-year"
                checked={groupByYear}
                onChange={(event) => setGroupByYear(event.target.checked)}
              />
              <span>{t("transfer.groupByYear")}</span>
            </label>
          </div>
          <span className="text-muted-foreground">{t("transfer.origin")}</span>
          <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
            <Checkbox
              name="import-record-source"
              checked={recordSource}
              onChange={(event) => setRecordSource(event.target.checked)}
            />
            <span>{t("transfer.recordSourceOn", { count: selected.sourcePropertyNoteCount })}</span>
          </label>
          <span className="text-muted-foreground">{t("transfer.source")}</span>
          <span className="truncate font-mono text-[11px]" title={request.sourcePath}>
            {request.sourcePath}
          </span>
        </div>

        <div className="grid grid-cols-5 divide-x divide-border border-y border-border">
          {[
            [t("transfer.statNotes"), selected.noteCount],
            [t("transfer.statFolders"), selected.folderCount],
            [t("transfer.statImages"), selected.localImageCount],
            [t("transfer.statTags"), selected.createdTagCount],
            [t("transfer.statProperties"), selected.propertyCount],
          ].map(([label, value]) => (
            <div key={label} className="grid gap-0.5 px-2.5 py-2">
              <span className={sectionLabelClass}>{label}</span>
              <span className="font-mono text-base tabular-nums">{value}</span>
            </div>
          ))}
        </div>

        <section className="grid gap-1.5">
          <h3 className={cn("m-0", sectionLabelClass)}>{t("transfer.review")}</h3>
          {selected.warningLines.length > 0 ? (
            <ul className="m-0 grid max-h-40 gap-1 overflow-y-auto border-l-2 border-amber-500/45 py-0.5 pl-3 text-muted-foreground">
              {selected.warningLines.map((line, index) => (
                <li key={`${index}:${line}`} className="break-words">
                  {line}
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 text-muted-foreground">{t("transfer.noWarnings")}</p>
          )}
        </section>

        <p className="m-0 text-[11px] text-muted-foreground">{t("transfer.previewNote")}</p>

        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button onClick={() => finish(null)}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            onClick={() =>
              finish({
                sourceId: selected.sourceId,
                destinationFolderId,
                duplicateMode,
                recordSource,
                groupIntoSourceFolder,
                groupByYear,
              })
            }
          >
            {t("transfer.importNotes", { count: selected.noteCount })}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
