import {
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { useRendererSelector } from "@skriuw/renderer-core/store/use-renderer-selector";
import {
  activateReference,
  createEntityOperation,
  mentionMenuItems,
  type MentionMenuItem,
} from "@/features/references/shell";
import { cn } from "@skriuw/shared/helpers/cn";
import { commitReferenceOperations } from "@/store/commit";
import {
  eventTextPieces,
  referenceTrigger,
  type NamedEntity,
  type ReferenceTrigger,
} from "./event-text";
import { useT } from "@/shared/i18n/use-t";
import { t } from "@/shared/i18n/translate";

type Menu = ReferenceTrigger & { to: number; index: number };

type FieldProps = {
  store: RendererStore;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  fieldRef?: Ref<HTMLInputElement & HTMLTextAreaElement>;
  className?: string;
  ariaLabel?: string;
  placeholder?: string;
};

function itemLabel(item: MentionMenuItem): string {
  if (item.type === "create")
    return t(item.kind === "tag" ? "calendar.createTag" : "calendar.createPerson", {
      name: item.name,
    });
  if (item.type === "suggestion") {
    return `${item.suggestion.kind === "tag" ? "#" : "$"}${item.suggestion.label}`;
  }
  return "";
}

function itemColor(state: RendererState, item: MentionMenuItem): string | null {
  if (item.type !== "suggestion") return null;
  const { kind, id } = item.suggestion;
  if (kind === "tag") return state.tags.get(id)?.color ?? null;
  if (kind === "person") return state.people.get(id)?.color ?? null;
  return null;
}

/**
 * @name ReferenceTextField
 * @description A text input or textarea for an event's title or notes that
 * suggests existing tags after `#` and people after `$`, and creates one
 * from the typed name when none matches.
 * @example <ReferenceTextField store={store} value={title} onChange={setTitle} ariaLabel="Title" />
 */
export function ReferenceTextField({
  store,
  value,
  onChange,
  multiline = false,
  fieldRef,
  className,
  ariaLabel,
  placeholder,
}: FieldProps) {
  const t = useT();
  const listId = useId();
  const [menu, setMenu] = useState<Menu | null>(null);
  const element = useRef<(HTMLInputElement & HTMLTextAreaElement) | null>(null);
  const caretAfter = useRef<number | null>(null);
  const items = useMemo(
    () =>
      menu === null ? [] : mentionMenuItems(store.getState(), menu.trigger, menu.query).slice(0, 8),
    [menu, store],
  );
  const active =
    items.length === 0 ? 0 : (((menu?.index ?? 0) % items.length) + items.length) % items.length;

  useLayoutEffect(() => {
    const caret = caretAfter.current;
    if (caret === null || element.current === null) return;
    caretAfter.current = null;
    element.current.setSelectionRange(caret, caret);
  });

  function attach(node: (HTMLInputElement & HTMLTextAreaElement) | null): void {
    element.current = node;
    if (typeof fieldRef === "function") fieldRef(node);
    else if (fieldRef) fieldRef.current = node;
  }

  function follow(target: HTMLInputElement | HTMLTextAreaElement): void {
    const caret = target.selectionStart;
    if (caret === null || caret !== target.selectionEnd) {
      setMenu(null);
      return;
    }
    const found = referenceTrigger(target.value.slice(0, caret));
    setMenu((current) =>
      found === null
        ? null
        : {
            ...found,
            to: caret,
            index: current !== null && current.query === found.query ? current.index : 0,
          },
    );
  }

  function accept(item: MentionMenuItem): void {
    if (menu === null) return;
    let label: string;
    if (item.type === "suggestion") {
      label = item.suggestion.label;
    } else if (item.type === "create" && item.kind !== "note") {
      label = item.name;
      commitReferenceOperations(store, [
        createEntityOperation(item.kind, crypto.randomUUID(), item.name, null, Date.now()),
      ]);
    } else {
      return;
    }
    const inserted = `${menu.trigger}${label} `;
    caretAfter.current = menu.from + inserted.length;
    onChange(`${value.slice(0, menu.from)}${inserted}${value.slice(menu.to)}`);
    setMenu(null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void {
    if (menu === null || items.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setMenu({ ...menu, index: active + step });
    } else if ((event.key === "Enter" && !event.metaKey && !event.ctrlKey) || event.key === "Tab") {
      const item = items[active];
      if (!item) return;
      event.preventDefault();
      accept(item);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setMenu(null);
    }
  }

  function onInput(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>): void {
    onChange(event.target.value);
    follow(event.target);
  }

  const shared = {
    ref: attach,
    value,
    "aria-label": ariaLabel,
    placeholder,
    role: "combobox",
    "aria-autocomplete": "list" as const,
    "aria-expanded": items.length > 0,
    "aria-controls": listId,
    "aria-activedescendant": items.length > 0 ? `${listId}-${active}` : undefined,
    onChange: onInput,
    onKeyDown,
    onSelect: (event: { currentTarget: HTMLInputElement | HTMLTextAreaElement }) =>
      follow(event.currentTarget),
    onBlur: () => setMenu(null),
    className,
  };
  const state = store.getState();

  return (
    <div className="relative">
      {multiline ? <textarea rows={4} {...shared} /> : <input {...shared} />}
      {items.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={menu?.trigger === "#" ? t("calendar.tags") : t("calendar.people")}
          className="absolute top-[calc(100%+4px)] left-0 z-50 m-0 max-h-60 min-w-48 list-none overflow-y-auto overscroll-contain rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl"
        >
          {items.map((item, index) => {
            const color = itemColor(state, item);
            return (
              <li
                key={item.type === "suggestion" ? item.suggestion.id : `create-${index}`}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                data-active={index === active}
                onPointerDown={(event) => {
                  event.preventDefault();
                  accept(item);
                }}
                onPointerEnter={() => setMenu((current) => current && { ...current, index })}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md py-1.5 pr-3 pl-2 text-xs text-muted-foreground select-none",
                  "data-[active=true]:bg-accent data-[active=true]:text-foreground",
                  item.type === "create" && "italic",
                )}
              >
                {color ? (
                  <span
                    aria-hidden
                    className="size-2 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                    data-color-sample
                  />
                ) : null}
                <span className="truncate">{itemLabel(item)}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

function selectEntities(state: RendererState): {
  tags: ReadonlyMap<string, { name: string; color: string | null }>;
  people: ReadonlyMap<string, { name: string; color: string | null }>;
} {
  return { tags: state.tags, people: state.people };
}

function sameEntities(
  left: ReturnType<typeof selectEntities>,
  right: ReturnType<typeof selectEntities>,
): boolean {
  return left.tags === right.tags && left.people === right.people;
}

function entitiesOf(
  map: ReadonlyMap<string, { name: string; color: string | null }>,
): NamedEntity[] {
  return [...map].map(([id, entity]) => ({ id, name: entity.name, color: entity.color }));
}

/**
 * @name ReferenceText
 * @description Shows an event's title or notes with each `#tag` and
 * `$person` that names an existing one as a link to its page.
 * @example <ReferenceText store={store} text={draft.description} />
 */
export function ReferenceText({ store, text }: { store: RendererStore; text: string }) {
  const { tags, people } = useRendererSelector(store, selectEntities, sameEntities);
  const pieces = useMemo(
    () => eventTextPieces(text, entitiesOf(tags), entitiesOf(people)),
    [text, tags, people],
  );
  return pieces.map((piece, index) =>
    piece.kind === "text" ? (
      <span key={index}>{piece.text}</span>
    ) : (
      <button
        key={index}
        type="button"
        data-ref-availability="resolved"
        data-ref-colored={piece.color ? "true" : undefined}
        style={piece.color ? { ["--reference-token-color" as string]: piece.color } : undefined}
        onClick={() => activateReference(store, piece.kind, piece.id)}
        className={cn(
          "reference-token cursor-pointer border-0 font-[inherit] text-[length:inherit] leading-[inherit] whitespace-normal",
          `reference-token-${piece.kind}`,
        )}
      >
        {piece.text}
      </button>
    ),
  );
}
