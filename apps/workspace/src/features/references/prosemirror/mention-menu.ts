import type { EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { eventMentionSource } from "../references/event-source";
import {
  mentionMenuItems,
  normalizedMentionIndex,
  type MentionMenuItem,
} from "../mentions/menu-items";
import {
  acceptMentionItem,
  mentionPluginKey,
  mentionState,
  type MentionContext,
} from "./mention-commands";
import { t } from "@/shared/i18n/translate";

type MenuView = {
  update: (view: EditorView, previousState: EditorState) => void;
  destroy: () => void;
};

const GROUP_LABELS = {
  tags: "references.groupTags",
  people: "references.groupPeople",
  notes: "references.groupNotes",
  events: "references.groupEvents",
} as const;

const CREATE_LABELS = {
  tag: "references.createTag",
  person: "references.createPerson",
  note: "references.createNote",
} as const;

function optionLabel(item: MentionMenuItem): string {
  if (item.type === "event") return item.event.label;
  if (item.type === "create-event") return item.label;
  if (item.type === "create") {
    return t("references.createNamed", {
      action: t(CREATE_LABELS[item.kind]),
      name: item.name,
    });
  }
  const prefix =
    item.suggestion.kind === "tag" ? "#" : item.suggestion.kind === "person" ? "$" : "@";
  return `${prefix}${item.suggestion.label}`;
}

function suggestionColor(state: RendererState, item: MentionMenuItem): string | null {
  if (item.type === "event") return item.event.color;
  if (item.type !== "suggestion") {
    return null;
  }
  if (item.suggestion.kind === "tag") {
    return state.tags.get(item.suggestion.id)?.color ?? null;
  }
  if (item.suggestion.kind === "person") {
    return state.people.get(item.suggestion.id)?.color ?? null;
  }
  return null;
}

function keepVisible(root: HTMLElement, option: HTMLElement): void {
  const top = option.offsetTop;
  const bottom = top + option.offsetHeight;
  if (top < root.scrollTop) {
    root.scrollTop = top;
    return;
  }
  if (bottom > root.scrollTop + root.clientHeight) {
    root.scrollTop = bottom - root.clientHeight;
  }
}

export function createMentionMenu(view: EditorView, context: MentionContext): MenuView {
  const root = view.dom.ownerDocument.createElement("div");
  root.className = "mention-menu";
  root.setAttribute("role", "listbox");
  root.setAttribute("aria-label", t("references.suggestions"));
  root.hidden = true;
  const status = view.dom.ownerDocument.createElement("div");
  status.className = "mention-menu-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  const host = view.dom.parentElement ?? view.dom.ownerDocument.body;
  host.append(root, status);

  function close(): void {
    root.hidden = true;
    root.replaceChildren();
    status.textContent = "";
    view.dom.removeAttribute("aria-activedescendant");
  }

  function render(): void {
    const current = mentionState(view.state);
    if (!current.active) {
      close();
      return;
    }
    const rendererState = context.getState();
    const items = mentionMenuItems(rendererState, current.trigger, current.query);
    const selected = normalizedMentionIndex(current.index, items.length);
    root.replaceChildren();
    let selectedOption: HTMLElement | null = null;
    if (items.length === 0) {
      const empty = view.dom.ownerDocument.createElement("div");
      empty.className = "mention-menu-empty";
      empty.setAttribute("role", "option");
      empty.setAttribute("aria-disabled", "true");
      empty.setAttribute("aria-selected", "false");
      empty.textContent = t("references.noMatches");
      root.append(empty);
      status.textContent = t("references.noMatches");
    } else {
      let renderedGroup = "";
      items.forEach((item, index) => {
        const group = item.type === "create" || item.type === "create-event" ? "" : item.group;
        if (group && group !== renderedGroup) {
          renderedGroup = group;
          const heading = view.dom.ownerDocument.createElement("div");
          heading.className = "mention-menu-group";
          heading.setAttribute("aria-hidden", "true");
          heading.textContent = t(GROUP_LABELS[group]);
          root.append(heading);
        }
        const option = view.dom.ownerDocument.createElement("button");
        option.type = "button";
        option.id = `mention-option-${index}`;
        option.className = "mention-menu-option";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", index === selected ? "true" : "false");
        option.classList.toggle("is-selected", index === selected);
        if (index === selected) {
          selectedOption = option;
        }
        option.classList.toggle(
          "is-create",
          item.type === "create" || item.type === "create-event",
        );
        const color = suggestionColor(rendererState, item);
        if (color) {
          const swatch = view.dom.ownerDocument.createElement("span");
          swatch.className = "mention-menu-swatch";
          swatch.setAttribute("aria-hidden", "true");
          swatch.style.backgroundColor = color;
          const label = view.dom.ownerDocument.createElement("span");
          label.textContent = optionLabel(item);
          option.append(swatch, label);
        } else {
          option.textContent = optionLabel(item);
        }
        option.addEventListener("mousedown", (event) => {
          event.preventDefault();
          acceptMentionItem(view, item, context);
        });
        root.append(option);
      });
      status.textContent = t("references.suggestionCount", { count: items.length });
      view.dom.setAttribute("aria-activedescendant", `mention-option-${selected}`);
    }
    const coords = view.coordsAtPos(current.to);
    root.style.left = `${coords.left}px`;
    root.style.top = `${coords.bottom + 4}px`;
    root.hidden = false;
    if (selected === 0) {
      root.scrollTop = 0;
    } else if (selectedOption) {
      keepVisible(root, selectedOption);
    }
  }

  render();
  const unsubscribeEvents = eventMentionSource()?.subscribe(() => {
    if (mentionState(view.state).active) render();
  });
  return {
    update(_view, previousState) {
      const previous = mentionPluginKey.getState(previousState);
      const current = mentionState(view.state);
      if (!current.active && !(previous?.active ?? false)) {
        return;
      }
      render();
    },
    destroy() {
      unsubscribeEvents?.();
      root.remove();
      status.remove();
    },
  };
}
