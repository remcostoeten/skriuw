import type { EditorView } from "prosemirror-view";
import { filterSlashItems } from "./slash-commands";
import type { SlashMenu } from "./slash-state";
import type { SlashMenuController } from "./use-slash-menu";
import { useT } from "@/shared/i18n/use-t";

type Props = {
  menu: SlashMenu;
  controller: SlashMenuController;
  attachSelected: (node: HTMLButtonElement | null) => void;
  getView: () => EditorView | null;
};

export function SlashMenuPopup({ menu, controller, attachSelected, getView }: Props) {
  const t = useT();
  const items = menu.open ? filterSlashItems(menu.trigger, menu.query) : [];
  if (!menu.open || items.length === 0) return null;
  return (
    <div
      className={menu.openUp ? "slash-menu is-above" : "slash-menu"}
      role="listbox"
      aria-label={menu.trigger === ":" ? t("editor.insertEmoji") : t("editor.insertBlock")}
      style={{ left: menu.x, top: menu.y }}
    >
      {items.map((command, index) => {
        const selected = index === menu.index % items.length;
        const groupStart = index === 0 || items[index - 1]?.group !== command.group;
        return (
          <div key={command.id}>
            {groupStart && <div className="slash-menu-group">{command.group}</div>}
            <button
              ref={selected ? attachSelected : undefined}
              type="button"
              role="option"
              aria-selected={selected}
              className={selected ? "is-selected" : ""}
              onMouseMove={() => {
                if (!selected) controller.hover(index);
              }}
              onMouseDown={(event) => {
                event.preventDefault();
                controller.run(getView(), command);
              }}
            >
              <span
                className={menu.trigger === ":" ? "slash-menu-icon is-emoji" : "slash-menu-icon"}
                aria-hidden="true"
              >
                {command.icon}
              </span>
              <span className="slash-menu-text">
                <span className="slash-menu-label">{command.label}</span>
                <span className="slash-menu-subtext">{command.subtext}</span>
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
