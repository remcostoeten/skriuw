import type { SlashTrigger } from "../schema";

export type SlashMenu = {
  open: boolean;
  trigger: SlashTrigger;
  query: string;
  index: number;
  x: number;
  y: number;
  openUp: boolean;
};

export const closedSlashMenu: SlashMenu = {
  open: false,
  trigger: "/",
  query: "",
  index: 0,
  x: 0,
  y: 0,
  openUp: false,
};

export function slashMenuEqual(left: SlashMenu, right: SlashMenu): boolean {
  return (
    left.open === right.open &&
    left.trigger === right.trigger &&
    left.query === right.query &&
    left.index === right.index &&
    left.x === right.x &&
    left.y === right.y &&
    left.openUp === right.openUp
  );
}

export const SLASH_MENU_WIDTH = 264;

export const SLASH_MENU_MAX_HEIGHT = 324;
