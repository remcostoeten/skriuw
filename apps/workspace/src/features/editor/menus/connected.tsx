import type { RendererState } from "@skriuw/renderer-core/store/types";
import type { ComponentProps } from "react";
import { AnnotationMenu } from "../annotations/menu";
import { LinkMenu } from "../links/menu";
import { BubbleMenu } from "./bubble";
import { type EditorMenuStore, useEditorMenu } from "./menu-store";

type ConnectedBubbleMenuProps = Omit<ComponentProps<typeof BubbleMenu>, "state"> & {
  menus: EditorMenuStore;
};

export function ConnectedBubbleMenu({ menus, ...props }: ConnectedBubbleMenuProps) {
  const state = useEditorMenu(menus, "bubble");
  return <BubbleMenu state={state} {...props} />;
}

type ConnectedLinkMenuProps = Omit<ComponentProps<typeof LinkMenu>, "state"> & {
  menus: EditorMenuStore;
};

export function ConnectedLinkMenu({ menus, ...props }: ConnectedLinkMenuProps) {
  const state = useEditorMenu(menus, "link");
  return <LinkMenu state={state} {...props} />;
}

type ConnectedAnnotationMenuProps = Omit<
  ComponentProps<typeof AnnotationMenu>,
  "state" | "thread"
> & {
  menus: EditorMenuStore;
  annotations: RendererState["annotations"];
};

export function ConnectedAnnotationMenu({
  menus,
  annotations,
  ...props
}: ConnectedAnnotationMenuProps) {
  const state = useEditorMenu(menus, "annotation");
  const thread = state.threadId ? (annotations.get(state.threadId) ?? null) : null;
  return <AnnotationMenu state={state} thread={thread} {...props} />;
}
