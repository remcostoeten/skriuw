import { useT } from "@/shared/i18n/use-t";
import { useState } from "react";
import { isBrowserRuntime } from "@/platform/runtime/runtime";
import { ThemePicker } from "@/features/settings-dialog/appearance/theme-picker";
import { QuickAddShortcut } from "./quick-add-shortcut";
import { SemanticSearchSettings } from "./semantic-search";
import { resetAllSettings } from "../reset-settings";
import { Button } from "@/shared/ui/button";
import { InlineConfirm } from "@/shared/ui/inline-confirm";
import { Dialog } from "@/shared/ui/dialog";
import { PalettePreview, SidebarTreePreview } from "./demos";
import { PALETTE_DENSITY_OPTIONS, PALETTE_SIZE_OPTIONS } from "@/commands/palette-options";
import { changedPreferenceCount } from "@/features/settings/settings-model";
import {
  SettingSegmented,
  SettingToggle,
  SettingsGroup,
  SettingsRow,
  settingsSection,
} from "@/shared/ui/settings-controls";
import { useEditableSettings } from "@/features/settings/use-editable-settings";
import type { SectionProps } from "@/features/settings-dialog/sections";

const BROWSER_RUNTIME = isBrowserRuntime();

export function AppearanceSection({ store }: SectionProps) {
  const t = useT();
  const { settings, change, changed } = useEditableSettings(store);
  const [confirmDisableAi, setConfirmDisableAi] = useState(false);
  const changedCount = changedPreferenceCount(settings);

  function changeAiEnabled(enabled: boolean): void {
    if (enabled) {
      change("aiEnabled", true);
      return;
    }
    setConfirmDisableAi(true);
  }

  function disableAi(): void {
    change("aiEnabled", false);
    setConfirmDisableAi(false);
  }

  return (
    <section aria-label={t("settingsAppearance.generalPreferences")} className={settingsSection}>
      <SettingsGroup
        id="theme"
        title={t("settingsAppearance.theme")}
        hint={t("settingsAppearance.appliedAcrossTheWorkspace")}
        keywords={t("settingsAppearance.themeKeywords")}
      >
        <SettingsRow label={t("settingsAppearance.colorTheme")} stack hideLabel>
          <ThemePicker value={settings.theme} onSelect={(themeId) => change("theme", themeId)} />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        id="sidebar"
        title={t("settingsAppearance.sidebar")}
        preview={
          <SidebarTreePreview compact={settings.compactSidebar} guides={settings.showTreeGuides} />
        }
      >
        <SettingToggle
          label={t("settingsAppearance.compactSidebar")}
          detail={t("settingsAppearance.useTighterSpacingInTheNotes")}
          checked={settings.compactSidebar}
          changed={changed("compactSidebar")}
          onChange={(checked) => change("compactSidebar", checked)}
        />
        <SettingToggle
          label={t("settingsAppearance.showTreeGuides")}
          detail={t("settingsAppearance.drawIndentGuidesForNestedNotes")}
          checked={settings.showTreeGuides}
          changed={changed("showTreeGuides")}
          onChange={(checked) => change("showTreeGuides", checked)}
        />
      </SettingsGroup>
      <SettingsGroup
        id="palette"
        title={t("settingsAppearance.commandPalette")}
        preview={<PalettePreview density={settings.paletteDensity} size={settings.paletteSize} />}
        keywords={t("settingsAppearance.paletteKeywords")}
      >
        <SettingSegmented
          label={t("settingsAppearance.rowDensity")}
          detail={t("settingsAppearance.howMuchSpaceEachResultIn")}
          value={settings.paletteDensity}
          options={PALETTE_DENSITY_OPTIONS}
          changed={changed("paletteDensity")}
          onChange={(value) => change("paletteDensity", value)}
        />
        <SettingSegmented
          label={t("settingsAppearance.commandPaletteSize")}
          detail={t("settingsAppearance.howTallAndWideTheCommand")}
          value={settings.paletteSize}
          options={PALETTE_SIZE_OPTIONS}
          changed={changed("paletteSize")}
          onChange={(value) => change("paletteSize", value)}
        />
      </SettingsGroup>
      <SettingsGroup
        id="workspace"
        title={t("settingsAppearance.workspace")}
        keywords={t("settingsAppearance.workspaceKeywords")}
      >
        <SettingSegmented
          label={t("settingsAppearance.language")}
          detail={t("settingsAppearance.languageDetail")}
          value={settings.language}
          options={[
            { value: "system", label: t("settingsAppearance.languageSystem") },
            { value: "en", label: "English" },
            { value: "nl", label: "Nederlands" },
          ]}
          changed={changed("language")}
          onChange={(value) => change("language", value)}
        />
        <SettingToggle
          label={t("settingsAppearance.rememberLastNote")}
          detail={t("settingsAppearance.returnToTheLastOpenNote")}
          checked={settings.rememberLastNote}
          changed={changed("rememberLastNote")}
          onChange={(checked) => change("rememberLastNote", checked)}
        />
        <SettingToggle
          label={t("settingsAppearance.showToastNotifications")}
          detail={t("settingsAppearance.showBriefNoticesLikeMovedTo")}
          checked={settings.showToasts}
          changed={changed("showToasts")}
          onChange={(checked) => change("showToasts", checked)}
        />
        <SettingToggle
          label={t("settingsAppearance.animatedIcons")}
          detail={t("settingsAppearance.playABriefAnimationWhenThe")}
          checked={settings.animatedIcons}
          changed={changed("animatedIcons")}
          onChange={(checked) => change("animatedIcons", checked)}
        />
      </SettingsGroup>
      {!BROWSER_RUNTIME && (
        <SettingsGroup id="optional" title={t("settingsAppearance.optionalFeatures")}>
          <SettingToggle
            label={t("settingsAppearance.aiFeatures")}
            detail={t("settingsAppearance.addAiProviderSettingsAndWriting")}
            checked={settings.aiEnabled}
            changed={changed("aiEnabled")}
            onChange={changeAiEnabled}
          />
        </SettingsGroup>
      )}
      {!BROWSER_RUNTIME && <QuickAddShortcut />}
      {!BROWSER_RUNTIME && <SemanticSearchSettings />}
      <SettingsGroup
        id="preferences"
        title={t("settingsAppearance.preferences")}
        hint={
          changedCount === 0
            ? t("settingsAppearance.allDefault")
            : t("settingsAppearance.preferencesDiffer", { count: changedCount })
        }
        keywords={t("settingsAppearance.resetKeywords")}
      >
        <SettingsRow
          label={t("settingsAppearance.resetPreferences")}
          detail={t("settingsAppearance.restoresAppearanceEditorAndKeyboardShortcuts")}
        >
          <InlineConfirm
            className="shrink-0"
            confirmLabel={t("settingsAppearance.resetPreferences")}
            onConfirm={() => resetAllSettings(store)}
            renderIdle={(arm) => (
              <Button variant="danger" onClick={arm}>
                {t("settingsAppearance.resetPreferences")}
              </Button>
            )}
          />
        </SettingsRow>
      </SettingsGroup>
      <Dialog
        open={confirmDisableAi}
        onOpenChange={setConfirmDisableAi}
        title={t("settingsAppearance.turnOffAiFeatures")}
        className="w-[min(440px,calc(100vw-24px))]"
      >
        <div className="space-y-4 px-4 py-4 text-sm leading-6 text-muted-foreground">
          <p className="m-0">{t("settingsAppearance.aiToolsAndSettingsWillDisappear")}</p>
          <p className="m-0">{t("settingsAppearance.savedProviderKeysHistoryAndPrompts")}</p>
          <div className="flex justify-end gap-2 pt-1">
            <Button onClick={() => setConfirmDisableAi(false)}>
              {t("settingsAppearance.keepEnabled")}
            </Button>
            <Button variant="dangerFilled" onClick={disableAi}>
              {t("settingsAppearance.turnOffAi")}
            </Button>
          </div>
        </div>
      </Dialog>
    </section>
  );
}
