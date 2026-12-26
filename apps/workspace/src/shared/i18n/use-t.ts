import { useSyncExternalStore } from "react";
import { currentTranslate, subscribeLanguage, type Translate } from "./translate";

/**
 * @name useT
 * @description `t` for components: the component redraws when the language
 * changes. Also use it as a dependency of memos that hold translated text.
 *
 * @example
 * const t = useT();
 * return <button>{t("common.cancel")}</button>;
 */
export function useT(): Translate {
  return useSyncExternalStore(subscribeLanguage, currentTranslate, currentTranslate);
}
