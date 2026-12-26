import { appRouteHash } from "@skriuw/renderer-core/route/app-route";
import type { RendererState, RendererStore } from "@skriuw/renderer-core/store/types";
import { cn } from "@skriuw/shared/helpers/cn";
import type { Node as ProseMirrorNode } from "prosemirror-model";
import type { NodeView } from "prosemirror-view";
import { defaultLinkTarget, openLinkAt } from "../links/open";
import { afterNextPaint } from "../persistence/save-timing";
import { requestBlockReveal } from "../reveal-controller";
import { renderEmbeddedBlock } from "./render";
import {
  type EmbedReference,
  type EmbedResolution,
  isWithheld,
  resolveBlockEmbed,
} from "./resolve";
import { t } from "@/shared/i18n/translate";

// Only addresses that leave the app are followed from an embedded copy.
const EXTERNAL_LINK = /^(?:https?|mailto):/i;

function referenceOf(node: ProseMirrorNode): EmbedReference {
  return {
    target: String(node.attrs.target),
    anchor: String(node.attrs.anchor),
    noteId: node.attrs.noteId ?? null,
  };
}

function notice(resolution: EmbedResolution, reference: EmbedReference): string {
  if (resolution.status === "locked") return t("editor.blockLocked");
  if (resolution.status === "trashed") return t("editor.sourceTrashed");
  if (resolution.status === "missing-note")
    return t("editor.noNoteCalled", { title: reference.target });
  if (resolution.status === "missing-block") {
    return t("editor.noBlockIn", { anchor: reference.anchor, title: resolution.title });
  }
  return "";
}

function paintKey(resolution: EmbedResolution): string {
  if (resolution.status === "ready") {
    return `ready\u0000${resolution.noteId}\u0000${resolution.title}\u0000${resolution.fingerprint}`;
  }
  return `${resolution.status}\u0000${"title" in resolution ? resolution.title : ""}`;
}

/**
 * @name openBlockEmbedSource
 * @description Opens the note an embed points at and moves to the block. False
 * when there is no note to open.
 *
 * @example
 * openBlockEmbedSource(store, view.state.selection.node);
 */
export function openBlockEmbedSource(store: RendererStore, node: ProseMirrorNode): boolean {
  const reference = referenceOf(node);
  const resolution = resolveBlockEmbed(store.getState(), reference, true);
  if (!("noteId" in resolution) || resolution.status === "trashed") return false;
  if (resolution.status === "ready") requestBlockReveal(resolution.noteId, reference.anchor);
  store.setActiveNote(resolution.noteId);
  window.location.hash = appRouteHash("notes");
  return true;
}

function samePublication(left: RendererState, right: RendererState): boolean {
  return (
    left.documents === right.documents &&
    left.nodes === right.nodes &&
    left.sourceNodes === right.sourceNodes &&
    left.images === right.images
  );
}

/**
 * @name createBlockEmbedNodeView
 * @description Shows a `block_embed` as a read-only copy of the source block.
 * A document is first read after a paint, so neither opening a note nor saving
 * one waits for it.
 *
 * @example
 * nodeViews: { block_embed: createBlockEmbedNodeView(store) }
 */
export function createBlockEmbedNodeView(store: RendererStore) {
  return function blockEmbedNodeView(initial: ProseMirrorNode): NodeView {
    const dom = document.createElement("div");
    dom.className = cn(
      "block-embed my-2 overflow-hidden rounded-lg border border-theme-divider transition-[border-color]",
    );
    dom.contentEditable = "false";
    const header = document.createElement("button");
    header.type = "button";
    header.className = cn(
      "block w-full cursor-pointer truncate border-0 bg-transparent px-3 pt-1.5 text-left font-sans text-[11.5px] text-theme-dim hover:text-foreground focus-visible:text-foreground",
    );
    const body = document.createElement("div");
    body.className = cn("px-3 pb-2 pt-1");
    dom.append(header, body);

    let node = initial;
    let painted = "";
    let shownNoteId: string | null = null;
    let cancel: (() => void) | null = null;

    function paint(resolution: EmbedResolution): void {
      const reference = referenceOf(node);
      const title = "title" in resolution ? resolution.title : reference.target;
      header.textContent = `${title} ^${reference.anchor}`;
      header.setAttribute("aria-label", t("editor.openEmbedSource", { title }));
      header.disabled = resolution.status === "missing-note" || resolution.status === "trashed";
      const key = paintKey(resolution);
      if (key === painted) return;
      painted = key;
      shownNoteId = resolution.status === "ready" ? resolution.noteId : null;
      if (resolution.status === "ready") {
        body.replaceChildren(renderEmbeddedBlock(resolution.block, store.getState()));
        return;
      }
      const message = document.createElement("p");
      message.className = cn("m-0 text-xs text-theme-secondary");
      message.textContent = notice(resolution, reference);
      body.replaceChildren(message);
    }

    function refresh(): void {
      cancel = null;
      paint(resolveBlockEmbed(store.getState(), referenceOf(node), true));
    }

    function schedule(): void {
      cancel?.();
      cancel = afterNextPaint(refresh);
    }

    function show(): void {
      const resolution = resolveBlockEmbed(store.getState(), referenceOf(node), false);
      paint(resolution);
      if (resolution.status === "pending") schedule();
    }

    function handleStoreChange(): void {
      if (shownNoteId !== null && isWithheld(store.getState(), shownNoteId)) refresh();
      else schedule();
    }

    header.addEventListener("click", () => openBlockEmbedSource(store, node));
    body.addEventListener("click", (event) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!link) return;
      event.preventDefault();
      const href = link.getAttribute("href") ?? "";
      if (!EXTERNAL_LINK.test(href)) return;
      openLinkAt(defaultLinkTarget(store.getState().settings), href).catch((error) => {
        console.error("open link rejected", error);
      });
    });
    body.addEventListener("auxclick", (event) => event.preventDefault());
    dom.addEventListener("contextmenu", (event) => event.stopPropagation());

    const unsubscribe = store.subscribe((state) => state, handleStoreChange, samePublication);
    show();

    return {
      dom,
      update(next) {
        if (next.type !== node.type) return false;
        const changed = !next.sameMarkup(node);
        node = next;
        if (changed) {
          painted = "";
          show();
        }
        return true;
      },
      selectNode() {
        dom.classList.add("ProseMirror-selectednode");
      },
      deselectNode() {
        dom.classList.remove("ProseMirror-selectednode");
      },
      stopEvent: (event) => event.target instanceof Node && event.target !== dom,
      ignoreMutation: () => true,
      destroy() {
        cancel?.();
        unsubscribe();
      },
    };
  };
}
