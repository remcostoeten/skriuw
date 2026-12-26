import { useT } from "@/shared/i18n/use-t";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog } from "@/shared/ui/dialog";
import {
  registerOpenedFileConflictListener,
  type OpenedFileConflictChoice,
  type OpenedFileConflictRequest,
} from "./opened-file-conflict-controller";

export function OpenedFileConflictHost() {
  const t = useT();
  const [request, setRequest] = useState<OpenedFileConflictRequest | null>(null);
  const requestRef = useRef<OpenedFileConflictRequest | null>(null);

  useEffect(() => {
    const unregister = registerOpenedFileConflictListener((next) => {
      requestRef.current = next;
      setRequest(next);
    });
    return () => {
      unregister();
      requestRef.current = null;
    };
  }, []);

  if (!request) {
    return null;
  }

  const [beforeTitle, afterTitle] = t("transfer.conflictDetail", { title: "{{title}}" }).split(
    "{{title}}",
  );

  function finish(choice: OpenedFileConflictChoice | null): void {
    const current = requestRef.current;
    requestRef.current = null;
    setRequest(null);
    current?.resolve(choice);
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          finish(null);
        }
      }}
      title={t("transfer.conflictTitle")}
      className="w-[min(460px,calc(100vw-24px))]"
    >
      <div className="grid gap-3 px-4 py-3.5 text-[13px] text-muted-foreground">
        <p className="m-0">
          {beforeTitle}
          <span className="text-foreground">{request.noteTitle}</span>
          {afterTitle}
        </p>
        <p
          className="m-0 break-all rounded-md border border-border bg-background/60 px-2.5 py-2 font-mono text-[11px]"
          title={request.filePath}
        >
          {request.filePath}
        </p>
        <p className="m-0 text-[12px]">{t("transfer.conflictChoices")}</p>
        <div className="flex justify-end gap-2 border-t border-border pt-3">
          <Button onClick={() => finish("note")}>{t("transfer.keepNote")}</Button>
          <Button onClick={() => finish("both")}>{t("transfer.keepBoth")}</Button>
          <Button variant="primary" onClick={() => finish("file")}>
            {t("transfer.useFile")}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
