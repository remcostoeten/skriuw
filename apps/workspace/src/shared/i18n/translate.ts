import { en } from "./en/catalog";

export type Language = "en" | "nl";

export type PluralMessage = {
  readonly zero?: string;
  readonly one: string;
  readonly two?: string;
  readonly few?: string;
  readonly many?: string;
  readonly other: string;
};

export type Message = string | PluralMessage;

export type MessageGroups = Readonly<Record<string, Readonly<Record<string, Message>>>>;

/** The shape a translation of one English area catalog must have. */
export type Translation<TArea> = {
  readonly [TName in keyof TArea]: TArea[TName] extends string ? string : PluralMessage;
};

export type Catalog = typeof en;

export type Area = keyof Catalog;

export type MessageKey = {
  [TArea in Area]: `${TArea}.${keyof Catalog[TArea] & string}`;
}[Area];

type Placeholder<TText> = TText extends `${string}{{${infer TName}}}${infer TRest}`
  ? TName | Placeholder<TRest>
  : never;

type EnglishMessage<TKey extends MessageKey> = TKey extends `${infer TArea}.${infer TName}`
  ? TArea extends Area
    ? TName extends keyof Catalog[TArea]
      ? Catalog[TArea][TName]
      : never
    : never
  : never;

type Values<TName extends string> = Readonly<Record<TName, string | number>>;

type ArgumentsFor<TMessage> = TMessage extends string
  ? [Placeholder<TMessage>] extends [never]
    ? []
    : [values: Values<Placeholder<TMessage>>]
  : TMessage extends { readonly one: infer TOne; readonly other: infer TOther }
    ? [
        values: Values<Exclude<Placeholder<TOne> | Placeholder<TOther>, "count">> & {
          readonly count: number;
        },
      ]
    : never;

export type MessageArguments<TKey extends MessageKey> = ArgumentsFor<EnglishMessage<TKey>>;

export type Translate = <TKey extends MessageKey>(
  key: TKey,
  ...values: MessageArguments<TKey>
) => string;

type MessageValues = Readonly<Record<string, string | number>>;

const PLACEHOLDER_PATTERN = /\{\{(\w+)\}\}/g;

function isPlural(message: Message): message is PluralMessage {
  return message instanceof Object;
}

function indexMessages(groups: MessageGroups): ReadonlyMap<string, Message> {
  return new Map(
    Object.entries(groups).flatMap(([area, messages]) =>
      Object.entries(messages).map(([name, message]) => [`${area}.${name}`, message] as const),
    ),
  );
}

const english = indexMessages(en);

let activeLanguage: Language = "en";
let activeMessages = english;
let activeTranslate: Translate = createTranslate();
const listeners = new Set<() => void>();

function createTranslate(): Translate {
  function translate<TKey extends MessageKey>(key: TKey, ...values: MessageArguments<TKey>) {
    return t(key, ...values);
  }
  return translate;
}

function render(key: string, values: MessageValues | undefined): string {
  const message = activeMessages.get(key) ?? english.get(key) ?? key;
  let text: string;
  if (isPlural(message)) {
    const category = new Intl.PluralRules(activeLanguage).select(Number(values?.count));
    text = message[category] ?? message.other;
  } else {
    text = message;
  }
  if (!values) {
    return text;
  }
  return text.replace(PLACEHOLDER_PATTERN, (placeholder, name: string) =>
    String(values[name] ?? placeholder),
  );
}

/**
 * @name t
 * @description The message for `key` in the active language, with `{{name}}`
 * placeholders filled in and the plural form chosen from `count`. Call it when
 * the text is shown, never at module level, or a language change is missed.
 * Components use `useT` instead so they redraw when the language changes.
 *
 * @example
 * t("sidebar.movedToTrash", { title: "Ideas" }); // "Moved “Ideas” to trash"
 */
export function t<TKey extends MessageKey>(key: TKey, ...values: MessageArguments<TKey>): string;
export function t(key: string, values?: MessageValues): string {
  return render(key, values);
}

/**
 * @name areaMessages
 * @description Every message of one area in the active language, with
 * placeholders removed and `…Keywords` messages left out. For search text, not
 * for display.
 *
 * @example
 * areaMessages("settingsMedia").some((line) => line.includes("unused"));
 */
export function areaMessages(area: Area): string[] {
  const names = Object.keys(en[area]).filter((name) => !name.endsWith("Keywords"));
  return names.flatMap((name) => {
    const message = activeMessages.get(`${area}.${name}`) ?? "";
    const forms = isPlural(message) ? Object.values(message) : [message];
    return forms.map(withoutPlaceholders);
  });
}

/**
 * @name searchText
 * @description A message without its placeholders, for search indexes.
 *
 * @example
 * searchText("settingsAbout.version"); // "Version"
 */
export function searchText(key: MessageKey): string {
  const message = activeMessages.get(key) ?? "";
  return withoutPlaceholders(isPlural(message) ? message.other : message);
}

function withoutPlaceholders(text: string): string {
  return text.replace(PLACEHOLDER_PATTERN, "").replace(/\s+/g, " ").trim();
}

/** The language the messages are shown in. */
export function currentLanguage(): Language {
  return activeLanguage;
}

/** A `t` whose identity changes with the language, for `useSyncExternalStore`. */
export function currentTranslate(): Translate {
  return activeTranslate;
}

/**
 * @name setMessages
 * @description Switches the shown language and tells subscribers. Call
 * `applyLanguage` instead, which loads the catalog first.
 *
 * @example
 * setMessages("nl", nl);
 */
export function setMessages(language: Language, groups: MessageGroups): void {
  if (language === activeLanguage) {
    return;
  }
  activeLanguage = language;
  activeMessages = language === "en" ? english : indexMessages(groups);
  activeTranslate = createTranslate();
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeLanguage(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
