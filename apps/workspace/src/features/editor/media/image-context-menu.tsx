import { InfoIcon, PencilIcon, ZoomInIcon } from "@/shared/icons/static";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/shared/ui/context-menu";
import { type RefObject, useRef, useState } from "react";
import { type ImageDialog, providedImageDialogs } from "../extensions";
import type { EditorSession } from "../session/session";
import { readImageAlt, renameImageNode } from "./image-actions";
import { useT } from "@/shared/i18n/use-t";

export type ImageMenuActions = {
  openMenu: (imageId: string, clientX: number, clientY: number) => void;
  rename: (imageId: string) => void;
  view: (imageId: string) => void;
  info: (imageId: string) => void;
  renameImage: (imageId: string, alt: string) => void;
};

export type ImageMenu = {
  actions: ImageMenuActions;
  imageId: string | null;
  dialog: ImageDialog | null;
  triggerRef: RefObject<HTMLSpanElement | null>;
  closeDialog: () => void;
};

export function useImageMenu(session: EditorSession): ImageMenu {
  const triggerRef = useRef<HTMLSpanElement>(null);
  const [imageId, setImageId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<ImageDialog | null>(null);
  const [actions] = useState<ImageMenuActions>(() => {
    function show(kind: "bigger" | "info", target: string): void {
      const view = session.view;
      const image = session.store.getState().images.get(target);
      if (!view || !image) return;
      setDialog({ kind, image, alt: readImageAlt(view.state.doc, target) });
    }
    return {
      openMenu: (target, clientX, clientY) => {
        setImageId(target);
        triggerRef.current?.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, clientX, clientY }),
        );
      },
      rename: (target) => {
        const view = session.view;
        if (!view) return;
        setDialog({
          kind: "rename",
          imageId: target,
          image: session.store.getState().images.get(target) ?? null,
          alt: readImageAlt(view.state.doc, target),
        });
      },
      view: (target) => show("bigger", target),
      info: (target) => show("info", target),
      renameImage: (target, alt) => {
        if (session.view) renameImageNode(session.view, target, alt);
      },
    };
  });
  return { actions, imageId, dialog, triggerRef, closeDialog: () => setDialog(null) };
}

type Props = {
  menu: ImageMenu;
  session: EditorSession;
};

export function ImageContextMenu({ menu, session }: Props) {
  const t = useT();
  const { actions, imageId, dialog, triggerRef } = menu;
  const ImageDialogs = providedImageDialogs();
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <span ref={triggerRef} aria-hidden="true" className="fixed left-0 top-0 h-0 w-0" />
        </ContextMenuTrigger>
        <ContextMenuContent className="w-52">
          <ContextMenuItem className="gap-2" onSelect={() => imageId && actions.rename(imageId)}>
            <PencilIcon size={14} />
            {t("editor.editImage")}
          </ContextMenuItem>
          <ContextMenuItem className="gap-2" onSelect={() => imageId && actions.view(imageId)}>
            <ZoomInIcon size={14} />
            {t("editor.viewBigger")}
          </ContextMenuItem>
          <ContextMenuItem className="gap-2" onSelect={() => imageId && actions.info(imageId)}>
            <InfoIcon size={14} />
            {t("editor.viewInfo")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
      {dialog && ImageDialogs && (
        <ImageDialogs
          store={session.store}
          dialog={dialog}
          renameImage={actions.renameImage}
          onClose={menu.closeDialog}
        />
      )}
    </>
  );
}
