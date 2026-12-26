import { applyLanguage } from "@/shared/i18n/language";
import { languagePreference } from "./settings-model";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";

function selectLanguagePreference(state: RendererState) {
  return languagePreference(state.settings);
}

/**
 * @name bindLanguage
 * @description Shows the workspace's language before the first render and keeps
 * it in step with the setting and, for `system`, with the device.
 *
 * @example
 * const unbindLanguage = await bindLanguage(store);
 */
export async function bindLanguage(store: RendererStore): Promise<() => void> {
  function apply(): Promise<void> {
    return applyLanguage(languagePreference(store.getState().settings));
  }
  function reapply(): void {
    void apply();
  }
  await apply();
  const unsubscribe = store.subscribe(selectLanguagePreference, reapply);
  window.addEventListener("languagechange", reapply);
  return () => {
    unsubscribe();
    window.removeEventListener("languagechange", reapply);
  };
}
