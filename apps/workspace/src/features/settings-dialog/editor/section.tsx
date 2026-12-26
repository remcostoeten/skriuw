import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { MathMacrosSettings } from "@/features/settings-dialog/editor/math-macros";
import { ReminderNotificationsSetting } from "@/features/settings-dialog/editor/reminder-notifications";
import { useEffect, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { updateSetting } from "@/features/settings/update-settings";
import {
  EDITOR_FONT_OPTIONS,
  EDITOR_LINE_HEIGHT_OPTIONS,
  VIM_CURSOR_STYLE_OPTIONS,
} from "@/features/settings/settings-model";
import type { SettingsViewModel } from "@/features/settings/settings-model";
import { EditorTypePreview } from "./type-preview";
import { cn } from "@skriuw/shared/helpers/cn";
import { Select, type SelectOption } from "@/shared/ui/select";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import { todayKey } from "@skriuw/renderer-core/journal/dates";
import { setJournalWordGoal } from "@/features/journal/actions";
import {
  MAX_WORD_GOAL,
  WORD_GOAL_PRESETS,
  parseWordGoalInput,
  selectWordGoalHistory,
  wordGoalOn,
} from "@skriuw/renderer-core/journal/word-goal";
import {
  SettingSegmented,
  SettingToggle,
  SettingsGroup,
  SettingsRow,
  settingsInputRow,
  settingsSection,
  settingsTextInput,
} from "@/shared/ui/settings-controls";
import { useEditableSettings } from "@/features/settings/use-editable-settings";
import type { SectionProps } from "@/features/settings-dialog/sections";
import { COARSE_POINTER_QUERY } from "@/shared/viewport/queries";
import { useMediaQuery } from "@/shared/viewport/use-media-query";

const BROWSER_RUNTIME = isBrowserRuntime();

const CUSTOM_GOAL = "custom";

function wordGoalOptions(): readonly SelectOption<string>[] {
  return [
    { value: "0", label: t("settingsEditor.goalOff") },
    ...WORD_GOAL_PRESETS.map((words) => ({
      value: `${words}`,
      label: t("settingsEditor.goalWords", { words }),
    })),
    { value: CUSTOM_GOAL, label: t("settingsEditor.goalCustom") },
  ];
}

export function EditorSection({ store }: SectionProps) {
  const t = useT();
  const { settings, change, changed } = useEditableSettings(store);
  const coarsePointer = useMediaQuery(COARSE_POINTER_QUERY);

  function handleKeyDown(event: ReactKeyboardEvent<HTMLElement>): void {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    const target = event.target;
    if (!(target instanceof HTMLElement) || !target.hasAttribute("data-directional-focus")) {
      return;
    }
    const controls = Array.from(
      event.currentTarget.querySelectorAll<HTMLElement>("[data-directional-focus]"),
    );
    const index = controls.indexOf(target);
    const next = controls[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) {
      return;
    }
    event.preventDefault();
    next.focus();
  }

  return (
    <section
      aria-label={t("settingsEditor.preferences")}
      className={settingsSection}
      onKeyDown={handleKeyDown}
    >
      <SettingsGroup
        id="typography"
        title={t("settingsEditor.typography")}
        preview={
          <EditorTypePreview
            font={settings.editorFont}
            lineHeight={settings.editorLineHeight}
            vimMode={settings.vimMode && !coarsePointer}
            vimCursorStyle={settings.vimCursorStyle}
            vimCursorBlink={settings.vimCursorBlink}
          />
        }
        keywords={t("settingsEditor.typographyKeywords")}
      >
        <SettingSegmented
          label={t("settingsEditor.editorFont")}
          detail={t("settingsEditor.usedForNoteContentInThe")}
          value={settings.editorFont}
          options={EDITOR_FONT_OPTIONS}
          changed={changed("editorFont")}
          onChange={(value) => change("editorFont", value)}
        />
        <SettingSegmented
          label={t("settingsEditor.lineSpacing")}
          detail={t("settingsEditor.howMuchRoomEachLineOf")}
          value={settings.editorLineHeight}
          options={EDITOR_LINE_HEIGHT_OPTIONS}
          changed={changed("editorLineHeight")}
          onChange={(value) => change("editorLineHeight", value)}
        />
      </SettingsGroup>
      <SettingsGroup
        id="writing"
        title={t("settingsEditor.writing")}
        keywords={t("settingsEditor.writingKeywords")}
      >
        <PlaceholderField
          store={store}
          settings={settings}
          changed={changed("editorPlaceholder")}
        />
        <SettingToggle
          label={t("settingsEditor.defaultToRawMarkdown")}
          detail={t("settingsEditor.newNotesOpenInTheRaw")}
          checked={settings.editorDefaultRawMode}
          changed={changed("editorDefaultRawMode")}
          onChange={(checked) => change("editorDefaultRawMode", checked)}
        />
        <SettingToggle
          label={t("settingsEditor.lineNumbers")}
          detail={t("settingsEditor.lineNumbersDetail")}
          checked={settings.editorLineNumbers}
          changed={changed("editorLineNumbers")}
          onChange={(checked) => change("editorLineNumbers", checked)}
        />
        <SettingToggle
          label={t("settingsEditor.rawLineNumbers")}
          detail={t("settingsEditor.rawLineNumbersDetail")}
          checked={settings.showLineNumbers}
          changed={changed("showLineNumbers")}
          onChange={(checked) => change("showLineNumbers", checked)}
        />
        {coarsePointer ? null : (
          <>
            <SettingToggle
              label={t("settingsEditor.vimKeybindings")}
              detail={t("settingsEditor.modalEditingInBothEditorsNormal")}
              checked={settings.vimMode}
              changed={changed("vimMode")}
              onChange={(checked) => change("vimMode", checked)}
            />
            <SettingSegmented
              label={t("settingsEditor.vimCursor")}
              detail={t("settingsEditor.theCursorStyleUsedInNormal")}
              value={settings.vimCursorStyle}
              options={VIM_CURSOR_STYLE_OPTIONS}
              changed={changed("vimCursorStyle")}
              onChange={(value) => change("vimCursorStyle", value)}
            />
            <SettingToggle
              label={t("settingsEditor.blinkVimCursor")}
              detail={t("settingsEditor.blinkTheNormalmodeCursorInBoth")}
              checked={settings.vimCursorBlink}
              changed={changed("vimCursorBlink")}
              onChange={(checked) => change("vimCursorBlink", checked)}
            />
          </>
        )}
      </SettingsGroup>
      <SettingsGroup
        id="focus"
        title={t("settingsEditor.focus")}
        keywords={t("settingsEditor.focusKeywords")}
      >
        <SettingToggle
          label={t("settingsEditor.typewriterScrolling")}
          detail={t("settingsEditor.keepTheLineYouAreTyping")}
          checked={settings.typewriterScrolling}
          changed={changed("typewriterScrolling")}
          onChange={(checked) => change("typewriterScrolling", checked)}
        />
        <SettingToggle
          label={t("settingsEditor.dimOtherParagraphsInFocusMode")}
          detail={t("settingsEditor.focusModeModshiftfFadesEveryBlock")}
          checked={settings.focusDimParagraphs}
          changed={changed("focusDimParagraphs")}
          onChange={(checked) => change("focusDimParagraphs", checked)}
        />
      </SettingsGroup>
      <SettingsGroup
        id="blocks"
        title={
          BROWSER_RUNTIME ? t("settingsEditor.blocksAndTabs") : t("settingsEditor.blocksTabsLinks")
        }
        keywords={t("settingsEditor.blocksKeywords")}
      >
        <SettingToggle
          label={t("settingsEditor.blockHandleOnHover")}
          detail={t("settingsEditor.hoveringABlockShowsAGutter")}
          checked={settings.blockDragHandle}
          changed={changed("blockDragHandle")}
          onChange={(checked) => change("blockDragHandle", checked)}
        />
        <SettingToggle
          label={t("settingsEditor.openNotesInTabs")}
          detail={t("settingsEditor.everyNoteYouOpenGetsIts")}
          checked={settings.openNotesInTabs}
          changed={changed("openNotesInTabs")}
          onChange={(checked) => change("openNotesInTabs", checked)}
        />
        {BROWSER_RUNTIME ? null : (
          <SettingToggle
            label={t("settingsEditor.openLinksInSkriuw")}
            detail={t("settingsEditor.linksOpenInASkriuwBrowser")}
            checked={settings.openLinksInApp}
            changed={changed("openLinksInApp")}
            onChange={(checked) => change("openLinksInApp", checked)}
          />
        )}
      </SettingsGroup>
      <SettingsGroup
        id="journal"
        title={t("settingsEditor.journal")}
        keywords={t("settingsEditor.journalKeywords")}
      >
        <SettingToggle
          label={t("settingsEditor.calendarPreview")}
          detail={t("settingsEditor.calendarPreviewDetail")}
          checked={settings.calendarPreview}
          changed={changed("calendarPreview")}
          onChange={(checked) => change("calendarPreview", checked)}
        />
        {BROWSER_RUNTIME && settings.calendarPreview ? <ReminderNotificationsSetting /> : null}
        <WordGoalSetting store={store} />
      </SettingsGroup>
      <MathMacrosSettings store={store} />
    </section>
  );
}

type Props = {
  store: SectionProps["store"];
  settings: SettingsViewModel;
  changed: boolean;
};

function PlaceholderField({ store, settings, changed }: Props) {
  const t = useT();
  const [value, setValue] = useState(settings.editorPlaceholder);

  useEffect(() => {
    setValue(settings.editorPlaceholder);
  }, [settings.editorPlaceholder]);

  return (
    <SettingsRow
      as="label"
      htmlFor="settings-placeholder"
      className={settingsInputRow}
      label={t("settingsEditor.emptyNotePrompt")}
      detail={t("settingsEditor.shownBeforeANoteHasContent")}
      changed={changed}
    >
      <input
        id="settings-placeholder"
        data-directional-focus
        className={settingsTextInput}
        type="text"
        value={value}
        maxLength={512}
        onChange={(event) => setValue(event.currentTarget.value)}
        onBlur={() => {
          if (value !== settings.editorPlaceholder) {
            updateSetting(store, "editorPlaceholder", value);
          }
        }}
      />
    </SettingsRow>
  );
}

function WordGoalSetting({ store }: { store: SectionProps["store"] }) {
  const t = useT();
  const history = useRendererSelector(store, selectWordGoalHistory);
  const goal = wordGoalOn(history, todayKey()) ?? 0;
  const isPreset = goal === 0 || WORD_GOAL_PRESETS.includes(goal);
  const [customOpen, setCustomOpen] = useState(!isPreset);
  const [draft, setDraft] = useState(isPreset ? "" : `${goal}`);
  const choice = customOpen || !isPreset ? CUSTOM_GOAL : `${goal}`;

  useEffect(() => {
    if (!isPreset) {
      setDraft(`${goal}`);
    }
  }, [goal, isPreset]);

  function choose(value: string): void {
    if (value === CUSTOM_GOAL) {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    setJournalWordGoal(store, Number(value));
  }

  function commitDraft(): void {
    const words = parseWordGoalInput(draft);
    if (words !== null) {
      setJournalWordGoal(store, words);
    }
  }

  return (
    <SettingsRow
      className={settingsInputRow}
      label={t("settingsEditor.dailyWordGoal")}
      detail={t("settingsEditor.showsQuietProgressInTheJournal")}
      changed={goal !== 0}
    >
      <span className="flex shrink-0 items-center gap-2">
        {choice === CUSTOM_GOAL && (
          <input
            type="text"
            inputMode="numeric"
            aria-label={t("settingsEditor.customDailyWordGoal")}
            data-directional-focus
            className={cn(settingsTextInput, "w-20 tabular-nums")}
            value={draft}
            placeholder={t("settingsEditor.goalRange", { max: MAX_WORD_GOAL })}
            onChange={(event) => setDraft(event.currentTarget.value)}
            onBlur={commitDraft}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                commitDraft();
              }
            }}
          />
        )}
        <Select
          label={t("settingsEditor.dailyWordGoal")}
          value={choice}
          options={wordGoalOptions()}
          onChange={choose}
          align="end"
        />
      </span>
    </SettingsRow>
  );
}
