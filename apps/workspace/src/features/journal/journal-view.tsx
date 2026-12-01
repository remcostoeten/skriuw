import { useState, useSyncExternalStore, type ComponentType } from "react";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { Tooltip } from "@skriuw/shared/ui/tooltip";
import { useShortcutHints } from "@/commands/hints";
import { SearchIcon } from "@/shared/icons/static";
import { toolbarIconButtonClass } from "@/shared/ui/toolbar-button";
import { WindowControlsSlot } from "@/shared/ui/window-controls-slot";
import { JournalGoToDateHost } from "./navigation/go-to-date-dialog";
import { useSelectedJournalKey } from "./navigation/selected-day";
import {
  JOURNAL_VIEW_MODES,
  journalViewMode,
  setJournalViewMode,
  subscribeJournalViewMode,
  type JournalViewMode,
} from "./view-mode";
import { MonthView } from "./views/month";
import { PageView } from "./views/page";
import { quietButton, type JournalViewProps } from "./views/parts";
import { StreamView } from "./views/stream";

type Props = {
  store: RendererStore;
  onOpenCommandPalette?: () => void;
};

type ViewEntry = {
  label: string;
  View: ComponentType<JournalViewProps>;
};

const SHORTCUT_IDS = ["journalNextView", "toggleCommandPalette"] as const;

const VIEWS: Record<JournalViewMode, ViewEntry> = {
  page: { label: "Page", View: PageView },
  stream: { label: "Stream", View: StreamView },
  month: { label: "Month", View: MonthView },
};

export function JournalView({ store, onOpenCommandPalette }: Props) {
  const selected = useSelectedJournalKey();
  const mode = useSyncExternalStore(subscribeJournalViewMode, journalViewMode);
  const hints = useShortcutHints(store, SHORTCUT_IDS);
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const { View } = VIEWS[mode];
  return (
    <main
      aria-label="Journal"
      className="col-[2/-1] flex min-h-0 min-w-0 flex-col overflow-hidden bg-theme-editor"
    >
      <div
        data-tauri-drag-region
        className="flex min-h-11 shrink-0 flex-wrap items-center border-b border-theme-divider px-3"
      >
        {onOpenCommandPalette && (
          <Tooltip label="Search" side="bottom" shortcut={hints.toggleCommandPalette}>
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className={toolbarIconButtonClass}
              aria-label="Search"
            >
              <SearchIcon size={16} />
            </button>
          </Tooltip>
        )}
        <Tooltip label="Next view" side="bottom" shortcut={hints.journalNextView}>
          <div
            role="group"
            aria-label="Journal view"
            className="flex shrink-0 items-center gap-0.5"
          >
            {JOURNAL_VIEW_MODES.map((candidate) => (
              <button
                key={candidate}
                type="button"
                aria-pressed={candidate === mode}
                className={quietButton}
                onClick={() => setJournalViewMode(candidate)}
              >
                {VIEWS[candidate].label}
              </button>
            ))}
          </div>
        </Tooltip>
        <div
          ref={setHeaderSlot}
          data-tauri-drag-region
          className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center justify-end gap-1 pl-3 max-[899px]:order-last max-[899px]:basis-full max-[899px]:pl-0"
        />
        <WindowControlsSlot className="-mr-3 max-[899px]:ml-auto" />
      </div>
      <View store={store} selected={selected} headerSlot={headerSlot} />
      <JournalGoToDateHost selectedKey={selected} />
    </main>
  );
}
