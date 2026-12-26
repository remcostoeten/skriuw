import { en } from "./en/catalog";
import { setMessages, type Language, type MessageGroups } from "./translate";

export type LanguagePreference = "system" | Language;

export const LANGUAGES: readonly Language[] = ["en", "nl"];

const STORAGE_KEY = "skriuw.language";

const CATALOGS: Record<Language, () => Promise<MessageGroups>> = {
  en: () => Promise.resolve(en),
  nl: () => import("./nl/catalog").then((module) => module.nl),
};

let latestRequest = 0;

export function isLanguagePreference(value: unknown): value is LanguagePreference {
  return value === "system" || LANGUAGES.some((language) => language === value);
}

/**
 * @name resolveLanguage
 * @description The language to show: the chosen one, or for `system` the first
 * of the device's languages that Skriuw speaks, and English otherwise.
 *
 * @example
 * resolveLanguage("system", ["fy-NL", "nl-NL", "en-US"]); // "nl"
 */
export function resolveLanguage(
  preference: LanguagePreference,
  systemLanguages: readonly string[],
): Language {
  if (preference !== "system") {
    return preference;
  }
  for (const tag of systemLanguages) {
    const primary = tag.toLowerCase().split("-")[0];
    const match = LANGUAGES.find((language) => language === primary);
    if (match) {
      return match;
    }
  }
  return "en";
}

/**
 * @name rememberedLanguage
 * @description The preference last applied on this device, for the screens
 * shown before the workspace settings can be read.
 *
 * @example
 * void applyLanguage(rememberedLanguage());
 */
export function rememberedLanguage(): LanguagePreference {
  try {
    const stored = globalThis.localStorage?.getItem(STORAGE_KEY);
    return isLanguagePreference(stored) ? stored : "system";
  } catch (error) {
    console.warn("the remembered language could not be read", error);
    return "system";
  }
}

function rememberLanguage(preference: LanguagePreference): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, preference);
  } catch (error) {
    console.warn("the language could not be remembered", error);
  }
}

/**
 * @name applyLanguage
 * @description Loads the catalog for a preference, shows it, and sets `lang` on
 * the document. When calls overlap, the latest one wins. A catalog that fails to
 * load leaves the app in English.
 *
 * @example
 * await applyLanguage("nl");
 */
export async function applyLanguage(preference: LanguagePreference): Promise<void> {
  latestRequest += 1;
  const request = latestRequest;
  rememberLanguage(preference);
  let language = resolveLanguage(preference, globalThis.navigator?.languages ?? []);
  let messages: MessageGroups = en;
  try {
    messages = await CATALOGS[language]();
  } catch (error) {
    console.error("the language catalog could not be loaded", error);
    language = "en";
  }
  if (request !== latestRequest) {
    return;
  }
  setMessages(language, messages);
  globalThis.document?.documentElement.setAttribute("lang", language);
}
