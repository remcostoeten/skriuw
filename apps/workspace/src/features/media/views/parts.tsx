import { useT } from "@/shared/i18n/use-t";
import { formatLocale } from "@/shared/i18n/format";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  MEDIA_ALT_MAX_BYTES,
  MEDIA_NAME_MAX_BYTES,
  mediaDisplayName,
  type MediaLibraryEntry,
  type MediaUsage,
} from "@/features/media/media-library-model";
import { mediaUsageDetail } from "@/features/media/media-usage";
import type { MediaLibrary } from "@/features/media/use-media-library";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { cn } from "@skriuw/shared/helpers/cn";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { useNearViewport } from "@/shared/viewport/use-near-viewport";
import { MEDIA_FILTERS, isDeletableMedia, type MediaFilter } from "./model";

export type OpenUsage = (usage: MediaUsage) => void;

export type MediaViewProps = {
  library: MediaLibrary;
  filter: MediaFilter;
  onFilterChange: (filter: MediaFilter) => void;
  onOpenUsage: OpenUsage;
  /** Header element the view portals its own controls into. */
  headerSlot: HTMLElement | null;
};

export const quietButton =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2.5 text-[13px] text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-theme-hover hover:text-foreground active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40 motion-reduce:active:scale-100 pointer-coarse:h-11 pointer-coarse:px-3";

export const dangerButton = cn(quietButton, "hover:bg-destructive/15 hover:text-destructive");

export const solidButton = cn(quietButton, "bg-theme-hover text-foreground hover:bg-theme-active");

export function formatDay(timestamp: number): string {
  return new Date(timestamp).toLocaleDateString(formatLocale(), {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function MediaFilters({
  filter,
  onChange,
}: {
  filter: MediaFilter;
  onChange: (filter: MediaFilter) => void;
}) {
  const t = useT();
  return (
    <div
      role="group"
      aria-label={t("settingsMedia.filterMedia")}
      className="flex min-w-0 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
    >
      {MEDIA_FILTERS.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={filter === option.id}
          className="h-8 shrink-0 cursor-pointer rounded-md border-0 bg-transparent px-2 text-[13px] text-theme-secondary transition-colors duration-150 hover:text-foreground aria-pressed:text-foreground pointer-coarse:h-11"
          onClick={() => onChange(option.id)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function EditableText({
  value,
  label,
  placeholder,
  maxLength,
  className,
  onSave,
}: {
  value: string;
  label: string;
  placeholder: string;
  maxLength: number;
  className?: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const cancelled = useRef(false);
  return (
    <input
      type="text"
      data-escape-local=""
      aria-label={label}
      value={draft}
      placeholder={placeholder}
      maxLength={maxLength}
      className={cn(
        "-mx-2 block h-8 w-[calc(100%+1rem)] min-w-0 rounded-md border-0 bg-transparent px-2 text-foreground text-ellipsis outline-none transition-colors duration-150 placeholder:text-muted-foreground hover:bg-theme-hover focus:bg-theme-hover pointer-coarse:h-11",
        className,
      )}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.currentTarget.blur();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancelled.current = true;
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
      onBlur={() => {
        if (!cancelled.current && draft.trim() !== value) onSave(draft.trim());
        cancelled.current = false;
      }}
    />
  );
}

type NameAndAltProps = {
  entry: MediaLibraryEntry;
  library: MediaLibrary;
  nameClass?: string;
};

export function NameAndAlt({ entry, library, nameClass }: NameAndAltProps) {
  const t = useT();
  return (
    <div>
      <EditableText
        key={`name:${entry.contentHash}:${entry.name}`}
        label={t("settingsMedia.name")}
        value={entry.name}
        placeholder={mediaDisplayName({ ...entry, name: "" })}
        maxLength={MEDIA_NAME_MAX_BYTES}
        className={cn("text-[15px] font-medium", nameClass)}
        onSave={(name) => library.rename(entry, { name })}
      />
      <EditableText
        key={`alt:${entry.contentHash}:${entry.alt}`}
        label={t("settingsMedia.description")}
        value={entry.alt}
        placeholder={t("media.addDescription")}
        maxLength={MEDIA_ALT_MAX_BYTES}
        className="text-[13px] text-theme-secondary focus:text-foreground"
        onSave={(alt) => library.rename(entry, { alt })}
      />
    </div>
  );
}

export function UsageLinks({
  entry,
  onOpenUsage,
}: {
  entry: MediaLibraryEntry;
  onOpenUsage: OpenUsage;
}) {
  return (
    <ul className="m-0 list-none p-0">
      {entry.usages.map((usage) => (
        <li key={`${usage.noteId}-${usage.surface}-${usage.placement}`}>
          <button
            type="button"
            className="-mx-2 flex min-h-8 w-[calc(100%+1rem)] cursor-pointer items-baseline gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[13px] text-foreground transition-colors duration-150 hover:bg-theme-hover pointer-coarse:min-h-11"
            onClick={() => onOpenUsage(usage)}
          >
            <span className="min-w-0 flex-1 truncate">{usage.title}</span>
            <span className="shrink-0 text-[12px] text-muted-foreground">
              {mediaUsageDetail(usage)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type DeleteButtonProps = {
  count: number;
  label?: string;
  onConfirm: () => void;
};

export function DeleteButton({ count, label, onConfirm }: DeleteButtonProps) {
  const t = useT();
  const [armed, setArmed] = useState(false);
  return (
    <span data-escape-local={armed ? "" : undefined}>
      <InlineConfirm
        armed={armed}
        onArmedChange={setArmed}
        confirmLabel={t("media.deleteFiles", { count })}
        message={t("media.cannotBeUndone")}
        onConfirm={() => {
          setArmed(false);
          onConfirm();
        }}
        renderIdle={(arm) => (
          <button type="button" className={dangerButton} disabled={count === 0} onClick={arm}>
            {label ?? t("settingsMedia.delete")}
          </button>
        )}
      />
    </span>
  );
}

type FileActionsProps = {
  entry: MediaLibraryEntry;
  library: MediaLibrary;
  onDeleted?: () => void;
};

export function FileActions({ entry, library, onDeleted }: FileActionsProps) {
  const t = useT();
  return (
    <>
      {!isBrowserRuntime() && !entry.missingBlob && (
        <button type="button" className={quietButton} onClick={() => library.reveal(entry)}>
          {t("settingsMedia.showInFileManager")}
        </button>
      )}
      {isDeletableMedia(entry) && (
        <DeleteButton
          count={1}
          onConfirm={() => {
            library.remove([entry]);
            onDeleted?.();
          }}
        />
      )}
    </>
  );
}

type EmptyMediaProps = {
  library: MediaLibrary;
  filter?: MediaFilter;
};

export function EmptyMedia({ library, filter = "all" }: EmptyMediaProps) {
  const t = useT();
  return (
    <p
      role="status"
      className="m-0 grid min-h-60 place-content-center px-6 text-center text-[13px] leading-6 text-muted-foreground"
    >
      {library.entries.length === 0
        ? t("media.noMediaYet")
        : filter === "unused"
          ? t("media.everyFileUsed")
          : t("settingsMedia.noMediaMatchesThisFilter")}
    </p>
  );
}

const PAGE_SIZE = 60;

type Page<T> = {
  shown: readonly T[];
  more: ReactNode;
};

export function usePaged<T>(items: readonly T[], pageSize = PAGE_SIZE): Page<T> {
  const [limit, setLimit] = useState(pageSize);
  return {
    shown: items.length > limit ? items.slice(0, limit) : items,
    more:
      items.length > limit ? (
        <PageEnd key={limit} onReach={() => setLimit((current) => current + pageSize)} />
      ) : null,
  };
}

function PageEnd({ onReach }: { onReach: () => void }) {
  const [ref, near] = useNearViewport<HTMLDivElement>("800px");
  useEffect(() => {
    if (near) onReach();
  }, [near]);
  return <div ref={ref} aria-hidden="true" className="h-px w-full" />;
}
