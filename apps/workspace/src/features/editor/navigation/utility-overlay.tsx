import { AnimatePresence, motion } from "motion/react";
import type { useEditorSearch } from "../search/use-search";
import { SearchWidget } from "../search/widget";
import {
  UTILITY_JUMP_WIDTH,
  UTILITY_MORPH_TRANSITION,
  UTILITY_SEARCH_WIDTH,
  UTILITY_SWAP_ENTER,
  UTILITY_SWAP_EXIT,
  UTILITY_SWAP_INITIAL,
} from "../utility-motion";
import { JumpToLinePanel } from "./jump-to-line-panel";
import type { useJumpToLine } from "./use-jump-to-line";

type Props = {
  mode: "jump" | "search";
  attachHost: (node: HTMLDivElement | null) => void;
  jump: ReturnType<typeof useJumpToLine>;
  search: ReturnType<typeof useEditorSearch>;
};

export function UtilityOverlay({ mode, attachHost, jump, search }: Props) {
  return (
    <motion.div
      ref={attachHost}
      initial={false}
      animate={{
        width: mode === "search" ? UTILITY_SEARCH_WIDTH : UTILITY_JUMP_WIDTH,
        height: "auto",
      }}
      transition={UTILITY_MORPH_TRANSITION}
      data-editor-utility-overlay
      data-mode={mode}
      className="@container/editor-search absolute right-3 top-3 z-40 max-w-[calc(100%_-_1.5rem)] origin-top-right overflow-hidden rounded-lg border border-border bg-popover p-1.5 text-[13px] text-foreground shadow-[0_12px_28px_-12px_hsl(var(--scrim)/0.32)]"
    >
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={mode}
          initial={UTILITY_SWAP_INITIAL}
          animate={UTILITY_SWAP_ENTER}
          exit={UTILITY_SWAP_EXIT}
          className="w-full"
        >
          {mode === "jump" ? (
            <JumpToLinePanel
              fieldId={jump.fieldId}
              inputRef={jump.inputRef}
              value={jump.value}
              onValueChange={jump.setValue}
              onKeyDown={jump.handleKeyDown}
              onBlur={jump.blur}
              onClose={jump.close}
              lineCount={jump.lineCount}
              placeholder={String(jump.caretLine)}
            />
          ) : (
            <SearchWidget
              ref={search.findInputRef}
              optionHints={search.optionHints}
              query={search.searchQuery}
              onQueryChange={search.setSearchQuery}
              replaceValue={search.replaceValue}
              onReplaceChange={search.setReplaceValue}
              showReplace={search.showReplace}
              onToggleReplace={() => search.setShowReplace((value) => !value)}
              options={search.searchOptions}
              onToggleOption={search.toggleSearchOption}
              current={search.matchInfo.current}
              total={search.matchInfo.total}
              regexError={search.regexError}
              onNext={search.handleNextMatch}
              onPrevious={search.handlePreviousMatch}
              onClose={search.closeSearch}
              onReplaceCurrent={search.handleReplaceCurrent}
              onReplaceAll={search.handleReplaceAll}
            />
          )}
        </motion.div>
      </AnimatePresence>
    </motion.div>
  );
}
