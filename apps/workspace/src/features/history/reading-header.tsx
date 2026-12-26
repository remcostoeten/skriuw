import { Tooltip } from "@skriuw/shared/ui/tooltip";
import {
  ChevronDownIcon,
  CloseIcon,
  CopyIcon,
  RotateCcwIcon,
  SplitViewIcon,
  SplitViewStackedIcon,
} from "@/shared/icons/static";
import { formatRelativeTime } from "@/shared/format/relative-time";
import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { cn } from "@skriuw/shared/helpers/cn";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import {
  SegmentedControl,
  settingsButton,
  settingsPress,
  settingsSegmentButton,
  settingsSegmentGroup,
  settingsTransition,
} from "@/shared/ui/settings-controls";
import { useMarkdownDiff } from "./diff/view";
import type { DiffLayout } from "./diff/split-model";
import { describeWordDelta, formatSignedWords } from "./timeline/ledger-model";
import { formatVersionClock, formatVersionTimestamp, type VersionListItem } from "./versions/model";

export type PreviewMode = "diff" | "full";

const MODE_OPTIONS: readonly { value: PreviewMode; label: string }[] = [
  {
    value: "diff",
    get label() {
      return t("history.changes");
    },
  },
  {
    value: "full",
    get label() {
      return t("history.revision");
    },
  },
];

const LAYOUT_OPTIONS: readonly { value: DiffLayout; label: string; Icon: typeof SplitViewIcon }[] =
  [
    {
      value: "unified",
      get label() {
        return t("history.unified");
      },
      Icon: SplitViewStackedIcon,
    },
    {
      value: "split",
      get label() {
        return t("history.sideBySide");
      },
      Icon: SplitViewIcon,
    },
  ];

const iconButton = cn(
  "grid size-[30px] shrink-0 cursor-pointer place-items-center rounded-[7px] border-0 bg-transparent text-theme-secondary hover:bg-theme-hover hover:text-foreground disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent disabled:active:scale-100",
  settingsTransition,
  settingsPress,
);

type Props = {
  item: VersionListItem;
  position: number;
  total: number;
  dayLabel: string;
  versionMarkdown: string | null;
  currentMarkdown: string | null;
  mode: PreviewMode;
  layout: DiffLayout;
  showLayout: boolean;
  restoring: boolean;
  hasNewer: boolean;
  hasOlder: boolean;
  onMode: (mode: PreviewMode) => void;
  onLayout: (layout: DiffLayout) => void;
  onStep: (step: 1 | -1) => void;
  onCopy: () => void;
  onRestore: () => void;
  onClose: () => void;
};

export function ReadingHeader({
  item,
  position,
  total,
  dayLabel,
  versionMarkdown,
  currentMarkdown,
  mode,
  layout,
  showLayout,
  restoring,
  hasNewer,
  hasOlder,
  onMode,
  onLayout,
  onStep,
  onCopy,
  onRestore,
  onClose,
}: Props) {
  const t = useT();
  const ready = versionMarkdown !== null;
  const wordDelta = formatSignedWords(item.wordDelta);
  return (
    <header className="history-reading-header flex h-[52px] flex-none items-center gap-3 border-b border-theme-divider px-5">
      <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
        <h2
          className="m-0 shrink-0 text-[14px] font-medium tracking-[-0.01em] text-foreground"
          title={formatVersionTimestamp(item.createdAt)}
        >
          {dayLabel}, {formatVersionClock(item.createdAt)}
        </h2>
        <p className="m-0 flex min-w-0 items-baseline gap-2 truncate text-[12px] tabular-nums text-theme-secondary">
          <span>
            {position === total
              ? t("history.latest")
              : t("history.positionOfTotal", { position, total })}
          </span>
          {dayLabel === t("history.today") && (
            <>
              <Dot />
              <span className="truncate">{formatRelativeTime(item.createdAt)}</span>
            </>
          )}
          {wordDelta !== "" && (
            <>
              <Dot />
              <span title={describeWordDelta(item.wordDelta)}>
                {t("history.wordsWithDelta", { delta: wordDelta })}
              </span>
            </>
          )}
          {ready && currentMarkdown !== null && (
            <LineStats versionMarkdown={versionMarkdown} currentMarkdown={currentMarkdown} />
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="flex items-center max-[720px]:hidden">
          <Tooltip label={t("history.newerRevisionHint")}>
            <button
              type="button"
              aria-label={t("history.newerRevision")}
              className={iconButton}
              disabled={!hasNewer}
              onClick={() => onStep(-1)}
            >
              <ChevronDownIcon size={14} className="rotate-180" />
            </button>
          </Tooltip>
          <Tooltip label={t("history.olderRevisionHint")}>
            <button
              type="button"
              aria-label={t("history.olderRevision")}
              className={iconButton}
              disabled={!hasOlder}
              onClick={() => onStep(1)}
            >
              <ChevronDownIcon size={14} />
            </button>
          </Tooltip>
        </div>
        {showLayout && mode === "diff" && <LayoutToggle layout={layout} onChange={onLayout} />}
        {currentMarkdown !== null && (
          <SegmentedControl
            label={t("history.previewMode")}
            value={mode}
            options={MODE_OPTIONS}
            onChange={onMode}
          />
        )}
        <Tooltip label={t("history.copyMarkdownHint")}>
          <button
            type="button"
            aria-label={t("history.copyRevisionMarkdown")}
            aria-keyshortcuts="C"
            className={iconButton}
            disabled={!ready}
            onClick={onCopy}
          >
            <CopyIcon size={14} />
          </button>
        </Tooltip>
        <InlineConfirm
          confirmLabel={t("history.restore")}
          message={t("history.replaceConfirm")}
          onConfirm={onRestore}
          renderIdle={(arm) => (
            <button
              type="button"
              className={settingsButton}
              disabled={!ready || restoring}
              onClick={arm}
            >
              <RotateCcwIcon size={13} />
              {restoring ? t("history.restoring") : t("history.restore")}
            </button>
          )}
        />
        <Tooltip label={t("history.closeHint")}>
          <button
            type="button"
            aria-label={t("history.closeRevision")}
            className={iconButton}
            onClick={onClose}
          >
            <CloseIcon size={13} />
          </button>
        </Tooltip>
      </div>
    </header>
  );
}

function Dot() {
  return (
    <span aria-hidden="true" className="text-theme-dim">
      ·
    </span>
  );
}

type LineStatsProps = {
  versionMarkdown: string;
  currentMarkdown: string;
};

function LineStats({ versionMarkdown, currentMarkdown }: LineStatsProps) {
  const t = useT();
  const diff = useMarkdownDiff(versionMarkdown, currentMarkdown);
  if (diff.stats.added === 0 && diff.stats.removed === 0) {
    return (
      <>
        <Dot />
        <span>{t("history.sameAsNow")}</span>
      </>
    );
  }
  return (
    <>
      <Dot />
      <span
        className="font-mono text-[11px]"
        title={t("history.lineStats", {
          count: diff.stats.added,
          removed: diff.stats.removed,
        })}
      >
        <span className="diff-stat-added">+{diff.stats.added}</span>{" "}
        <span className="diff-stat-removed">−{diff.stats.removed}</span>
        <span className="font-sans text-theme-dim"> {t("history.linesToNow")}</span>
      </span>
    </>
  );
}

type LayoutToggleProps = {
  layout: DiffLayout;
  onChange: (layout: DiffLayout) => void;
};

function LayoutToggle({ layout, onChange }: LayoutToggleProps) {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t("history.diffLayout")} className={settingsSegmentGroup}>
      {LAYOUT_OPTIONS.map((option) => {
        const active = layout === option.value;
        return (
          <Tooltip key={option.value} label={option.label}>
            <button
              type="button"
              role="radio"
              aria-checked={active}
              aria-label={option.label}
              onClick={() => onChange(option.value)}
              className={cn(settingsSegmentButton, "grid place-items-center px-1.5")}
            >
              <option.Icon size={13} />
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
