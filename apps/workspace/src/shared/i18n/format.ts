import { currentLanguage } from "./translate";

/**
 * @name formatLocale
 * @description The locale for dates and numbers. English keeps `englishLocale`,
 * by default the device's own. Another language uses the device's variant of it
 * when there is one, such as `nl-BE`.
 *
 * @example
 * value.toLocaleString(formatLocale());
 * new Intl.DateTimeFormat(formatLocale("en"), { weekday: "short" });
 */
export function formatLocale(englishLocale?: string): string | undefined {
  const language = currentLanguage();
  if (language === "en") {
    return englishLocale;
  }
  const own = globalThis.navigator?.languages?.find((tag) =>
    tag.toLowerCase().startsWith(`${language}-`),
  );
  return own ?? language;
}

/**
 * @name localDateFormat
 * @description A `DateTimeFormat` in the active language, built once per
 * language. Use it where a formatter would otherwise sit at module level.
 *
 * @example
 * const weekday = localDateFormat({ weekday: "short" }, "en");
 * weekday().format(new Date());
 */
export function localDateFormat(
  options: Intl.DateTimeFormatOptions,
  englishLocale?: string,
): () => Intl.DateTimeFormat {
  return perLocale((locale) => new Intl.DateTimeFormat(locale, options), englishLocale);
}

/**
 * @name perLocale
 * @description Builds a formatter once per locale and hands back the one for
 * the active language.
 *
 * @example
 * const relative = perLocale((locale) => new Intl.RelativeTimeFormat(locale));
 */
export function perLocale<TFormatter>(
  create: (locale: string | undefined) => TFormatter,
  englishLocale?: string,
): () => TFormatter {
  const built = new Map<string | undefined, TFormatter>();
  return function formatter() {
    const locale = formatLocale(englishLocale);
    const existing = built.get(locale);
    if (existing !== undefined) {
      return existing;
    }
    const created = create(locale);
    built.set(locale, created);
    return created;
  };
}
