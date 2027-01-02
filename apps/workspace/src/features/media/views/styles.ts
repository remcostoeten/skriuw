import { cn } from "@skriuw/shared/helpers/cn";

export const quietButton =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border-0 bg-transparent px-2.5 text-[13px] text-muted-foreground transition-[color,background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] hover:bg-theme-hover hover:text-foreground active:scale-[0.97] disabled:pointer-events-none disabled:opacity-40 motion-reduce:active:scale-100 pointer-coarse:h-11 pointer-coarse:px-3";

export const dangerButton = cn(quietButton, "hover:bg-destructive/15 hover:text-destructive");

export const solidButton = cn(quietButton, "bg-theme-hover text-foreground hover:bg-theme-active");
