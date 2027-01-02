import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { AUDIO_ACCEPT, DOCUMENT_ACCEPT } from "@/platform/browser/media-types";
import { useEffect, useRef, useState, useSyncExternalStore, type ComponentType } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import type { ShortcutActionId } from "@/commands/definitions";
import { useShortcutHints } from "@/commands/hints";
import { journalEntryDateKey } from "@skriuw/renderer-core/journal/days";
import { openJournalDay } from "@/features/journal/navigation";
import { MediaFolderBar } from "@/features/media/media-folder-bar";
import type { MediaUsage } from "@/features/media/media-library-model";
import { useMediaFolders } from "@/features/media/use-media-folders";
import { useMediaLibrary } from "@/features/media/use-media-library";
import { ContextView } from "@/features/media/views/context";
import { DeskView } from "@/features/media/views/desk";
import type { MediaFilter } from "@/features/media/views/model";
import type { MediaViewProps } from "@/features/media/views/parts";
import { quietButton, solidButton } from "@/features/media/views/styles";
import { WallView } from "@/features/media/views/wall";
import { activateNote } from "@/features/notes/navigation";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { AppIcon } from "@/shared/icons/app-icon";
import { replaceRouteHash } from "@/shared/routing/app-route";
import { cn } from "@skriuw/shared/helpers/cn";
import { KeyCaps } from "@/shared/ui/key-caps";
import { WindowControlsSlot } from "@/shared/ui/window-controls-slot";
import {
  MEDIA_VIEW_MODES,
  mediaViewMode,
  requestMediaAdd,
  setMediaViewMode,
  subscribeMediaAdd,
  subscribeMediaViewMode,
  type MediaViewMode,
} from "./view-mode";

const ACCEPTED_TYPES = `image/png,image/jpeg,image/gif,image/webp,image/svg+xml,video/mp4,video/webm,${AUDIO_ACCEPT},${DOCUMENT_ACCEPT}`;

const SHORTCUT_IDS = ["mediaViewWall", "mediaViewDesk", "mediaViewContext", "mediaAdd"] as const;

type MediaView = {
  label: string;
  shortcut: Extract<ShortcutActionId, (typeof SHORTCUT_IDS)[number]>;
  View: ComponentType<MediaViewProps>;
};

const VIEWS: Record<MediaViewMode, MediaView> = {
  wall: {
    get label() {
      return t("media.viewWall");
    },
    shortcut: "mediaViewWall",
    View: WallView,
  },
  desk: {
    get label() {
      return t("media.viewDesk");
    },
    shortcut: "mediaViewDesk",
    View: DeskView,
  },
  context: {
    get label() {
      return t("media.viewContext");
    },
    shortcut: "mediaViewContext",
    View: ContextView,
  },
};

type Props = {
  store: RendererStore;
};

export function MediaLibraryView({ store }: Props) {
  const t = useT();
  const folders = useMediaFolders(useMediaLibrary(store));
  const { library } = folders;
  const mode = useSyncExternalStore(subscribeMediaViewMode, mediaViewMode);
  const hints = useShortcutHints(store, SHORTCUT_IDS);
  const [filter, setFilter] = useState<MediaFilter>("all");
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { View } = VIEWS[mode];

  useEffect(() => subscribeMediaAdd(() => inputRef.current?.click()), []);

  function openUsage(usage: MediaUsage): void {
    if (usage.surface === "journal") {
      const dateKey = journalEntryDateKey(store.getState(), usage.noteId);
      if (dateKey !== null) openJournalDay(dateKey);
      return;
    }
    activateNote(store, usage.noteId);
    replaceRouteHash("#/notes");
  }

  return (
    <main
      className="col-[2/-1] flex min-h-0 min-w-0 flex-col overflow-hidden bg-theme-editor"
      aria-label={t("media.library")}
    >
      <header
        data-tauri-drag-region
        className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 border-b border-theme-divider/60 pl-4 max-[1099px]:pt-1.5 max-[899px]:pl-3"
      >
        <h1 className="m-0 text-[15px] font-semibold text-foreground">
          {t("settingsMedia.media")}
        </h1>
        <div
          ref={setHeaderSlot}
          data-tauri-drag-region
          className="flex h-14 min-w-0 flex-1 items-center gap-2 max-[1099px]:order-last max-[1099px]:mt-1 max-[1099px]:h-11 max-[1099px]:basis-full max-[1099px]:border-t max-[1099px]:border-theme-divider/60 max-[1099px]:pr-3"
        />
        <div
          role="group"
          aria-label={t("media.view")}
          className="flex shrink-0 items-center gap-0.5 max-[1099px]:ml-auto"
        >
          {MEDIA_VIEW_MODES.map((candidate) => {
            const { label, shortcut } = VIEWS[candidate];
            return (
              <button
                key={candidate}
                type="button"
                aria-pressed={candidate === mode}
                className={cn(
                  quietButton,
                  "max-[520px]:px-2 max-[520px]:text-[12.5px]",
                  candidate === mode && "bg-theme-hover text-foreground",
                )}
                onClick={() => setMediaViewMode(candidate)}
              >
                {label}
                <ShortcutCaps hint={hints[shortcut]} />
              </button>
            );
          })}
        </div>
        <span className="flex shrink-0 items-center gap-1 pr-3 max-[520px]:pr-2">
          {!isBrowserRuntime() && (
            <button
              type="button"
              className={cn(quietButton, "max-[899px]:hidden")}
              aria-label={t("media.showFolder")}
              title={t("media.showFolder")}
              onClick={library.revealFolder}
            >
              <AppIcon name="folder" size={16} />
            </button>
          )}
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            accept={ACCEPTED_TYPES}
            onChange={(event) => {
              library.add([...(event.currentTarget.files ?? [])]);
              event.currentTarget.value = "";
            }}
          />
          <button
            type="button"
            className={cn(solidButton, "max-[520px]:px-2.5 max-[520px]:text-[12.5px]")}
            onClick={requestMediaAdd}
          >
            <AppIcon name="plus" size={16} className="max-[899px]:hidden" />
            {t("media.add")}
            <ShortcutCaps hint={hints.mediaAdd} />
          </button>
        </span>
        <WindowControlsSlot className="ml-auto self-start" />
      </header>
      {library.status === "ready" && <MediaFolderBar {...folders.bar} />}
      {library.status === "failed" ? (
        <div
          role="alert"
          className="grid flex-1 place-content-center justify-items-center gap-2 text-[13px] text-muted-foreground"
        >
          {t("settingsMedia.theMediaLibraryCouldNotBe")}
          <button type="button" className={solidButton} onClick={library.retry}>
            {t("media.tryAgain")}
          </button>
        </div>
      ) : library.status !== "ready" ? null : folders.scope.kind !== "all" &&
        library.entries.length === 0 ? (
        <p
          role="status"
          className="m-0 grid flex-1 place-content-center px-6 text-center text-[13px] leading-6 text-muted-foreground"
        >
          {folders.scope.kind === "folder" ? t("media.folderEmptyHint") : t("media.everyFileFiled")}
        </p>
      ) : (
        <View
          key={folders.key}
          library={library}
          filter={filter}
          onFilterChange={setFilter}
          onOpenUsage={openUsage}
          headerSlot={headerSlot}
        />
      )}
    </main>
  );
}

function ShortcutCaps({ hint }: { hint: string | undefined }) {
  if (!hint) return null;
  return (
    <span aria-hidden="true" className="max-[899px]:hidden pointer-coarse:hidden">
      <KeyCaps keys={hint.split(/\s+/)} />
    </span>
  );
}
