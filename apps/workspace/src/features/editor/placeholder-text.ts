import { DEFAULT_WORKSPACE_SETTINGS } from "@/features/settings/settings-model";
import { t } from "@/shared/i18n/translate";

/**
 * @name placeholderText
 * @description The empty-note hint to show. The built-in default follows the
 * app language, and a hint the person typed stays as typed.
 *
 * @example
 * placeholderText("Start writing..."); // "Begin met schrijven..." in Dutch
 */
export function placeholderText(setting: string): string {
  return setting === DEFAULT_WORKSPACE_SETTINGS.editorPlaceholder
    ? t("editor.startWriting")
    : setting;
}
