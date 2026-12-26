import { t } from "@/shared/i18n/translate";
import { useT } from "@/shared/i18n/use-t";
import { useEffect, useRef, useState } from "react";
import type { FocusEvent, KeyboardEvent } from "react";
import { nearestSpaceId } from "@skriuw/renderer-core/store/tree-view";
import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { FolderIcon, PlusIcon } from "@/shared/icons/static";
import { cn } from "@skriuw/shared/helpers/cn";
import { KeyCaps } from "@/shared/ui/key-caps";
import { useListboxNavigation } from "@/shared/ui/use-listbox-navigation";
import { createSpace, makeSpace, spaceCandidates } from "./operations";

type Props = {
  store: RendererStore;
  onClose: (restoreFocus: boolean) => void;
};

type Option = { key: string; title: string; folderId: string | null };

function panelOptions(store: RendererStore, query: string): Option[] {
  const name = query.trim();
  const folders = spaceCandidates(store.getState(), query).map((node) => ({
    key: node.id,
    title: node.title,
    folderId: node.id,
  }));
  if (name === "") {
    return folders;
  }
  const blank = { key: "blank", title: t("sidebar.newSpaceNamed", { name }), folderId: null };
  const exact = folders[0]?.title.toLowerCase() === name.toLowerCase();
  return exact ? [...folders, blank] : [blank, ...folders];
}

/** Names a new space, or picks the folder that becomes one, in place. */
export function NewSpacePanel({ store, onClose }: Props) {
  const t = useT();
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const options = panelOptions(store, query);
  const { activeIndex, listRef, onKeyDown, setActiveIndex } = useListboxNavigation({
    count: options.length,
    onSelect: choose,
  });

  useEffect(() => inputRef.current?.focus(), []);

  function choose(index: number): void {
    const option = options[index];
    if (!option) {
      return;
    }
    onClose(false);
    if (option.folderId === null) {
      createSpace(store, query.trim());
    } else {
      makeSpace(store, option.folderId);
    }
  }

  function onInputKeyDown(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
      return;
    }
    onKeyDown(event);
  }

  function onBlur(event: FocusEvent<HTMLDivElement>): void {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      onClose(false);
    }
  }

  return (
    <div
      className="absolute inset-x-1.5 top-full z-20 overflow-hidden rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-xl motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-1 motion-safe:duration-100"
      onBlur={onBlur}
    >
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={t("sidebar.spaceNameOrFolder")}
        aria-expanded={options.length > 0}
        aria-controls="new-space-options"
        aria-activedescendant={options.length > 0 ? `new-space-option-${activeIndex}` : undefined}
        placeholder={t("sidebar.nameOrFolder")}
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setActiveIndex(0);
        }}
        onKeyDown={onInputKeyDown}
        className="h-8 w-full bg-transparent px-2 text-[13px] outline-none placeholder:text-theme-dim pointer-coarse:h-11"
      />
      {options.length > 0 && (
        <div
          ref={listRef}
          id="new-space-options"
          role="listbox"
          aria-label={t("sidebar.folders")}
          className="-mx-1 mt-1 border-t border-border px-1 pt-1"
        >
          {options.map((option, index) => {
            const spaceId =
              option.folderId === null ? null : nearestSpaceId(store.getState(), option.folderId);
            return (
              <button
                key={option.key}
                id={`new-space-option-${index}`}
                type="button"
                role="option"
                data-index={index}
                aria-selected={index === activeIndex}
                tabIndex={-1}
                onMouseDown={(event) => event.preventDefault()}
                onMouseMove={() => setActiveIndex(index)}
                onClick={() => choose(index)}
                className={cn(
                  "flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] pointer-coarse:h-11",
                  index === activeIndex ? "bg-accent text-foreground" : "text-muted-foreground",
                )}
              >
                {option.folderId === null ? <PlusIcon size={14} /> : <FolderIcon size={14} />}
                <span className="min-w-0 truncate">{option.title}</span>
                <span className="ml-auto flex max-w-[40%] shrink-0 items-center pl-2 text-[11px] text-theme-dim">
                  {index === activeIndex ? (
                    <KeyCaps keys={["Enter"]} className="pointer-coarse:hidden" />
                  ) : (
                    spaceId !== null && (
                      <span className="truncate">{store.getState().nodes.get(spaceId)?.title}</span>
                    )
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
