import { resolveImageBlobUrl } from "@/platform/runtime/media-urls";
import type { RendererState } from "@skriuw/renderer-core/store/types";
import { cn } from "@skriuw/shared/helpers/cn";
import { DOMSerializer } from "prosemirror-model";
import { mathMacrosFromSettings } from "../math/macros";
import { renderMath } from "../math/render";
import { productSchema } from "../schema/product-schema";
import type { BlockJson } from "./anchored-block";
import { t } from "@/shared/i18n/translate";

function label(text: string): HTMLElement {
  const element = document.createElement("div");
  element.className = cn(
    "rounded-md border border-theme-divider px-2.5 py-1.5 text-xs text-theme-dim",
  );
  element.textContent = text;
  return element;
}

const MEDIA_LABELS = new Map<string, "editor.video" | "editor.audio" | "editor.file">([
  ["video", "editor.video"],
  ["audio", "editor.audio"],
  ["file", "editor.file"],
]);

function placeholderFor(block: BlockJson): string | null {
  if (block.type === "excalidraw") return t("editor.drawing");
  if (block.type === "database_view") return t("editor.databaseBoard");
  if (block.type !== "media") return null;
  const kind = t(MEDIA_LABELS.get(String(block.attrs?.kind)) ?? "editor.video");
  return `${kind}: ${String(block.attrs?.title || t("editor.untitled"))}`;
}

function staticBlock(block: BlockJson): BlockJson {
  const text = placeholderFor(block);
  if (text !== null) return { type: "paragraph", content: [{ type: "text", text }] };
  return block.content ? { ...block, content: block.content.map(staticBlock) } : block;
}

function makeInert(root: HTMLElement): void {
  for (const element of root.querySelectorAll("*")) {
    element.removeAttribute("tabindex");
    element.removeAttribute("data-block-id");
    element.removeAttribute("data-task-id");
    element.removeAttribute("data-skriuw-annotation");
    element.removeAttribute("data-callout-fold");
    element.removeAttribute("aria-keyshortcuts");
    if (element.hasAttribute("data-toggle-open")) element.setAttribute("data-toggle-open", "true");
    if (element.getAttribute("role") === "button") element.removeAttribute("role");
    if (element.getAttribute("role") === "checkbox") element.setAttribute("aria-disabled", "true");
    if (element instanceof HTMLButtonElement) element.disabled = true;
  }
}

function paintImages(root: HTMLElement, state: RendererState): void {
  for (const element of root.querySelectorAll<HTMLImageElement>("img[data-image-id]")) {
    const image = state.images.get(element.dataset.imageId ?? "");
    element.removeAttribute("data-image-id");
    if (!image) continue;
    resolveImageBlobUrl(image.contentHash, image.mimeType)
      .then((url) => {
        element.src = url;
      })
      .catch((error) => console.error("embedded image failed to load", error));
  }
}

function paintMath(root: HTMLElement, state: RendererState): void {
  const macros = mathMacrosFromSettings(state.settings);
  for (const element of root.querySelectorAll<HTMLElement>("[data-math]")) {
    const block = element.dataset.math === "block";
    const tex = (block ? element.textContent : element.dataset.tex) ?? "";
    renderMath(tex, block, null, macros)
      .then((result) => {
        if (result.ok) element.innerHTML = result.html;
      })
      .catch((error) => console.error("embedded math failed to render", error));
  }
}

/**
 * @name renderEmbeddedBlock
 * @description A read-only DOM copy of one stored block. An embed inside it
 * stays as its own `![[Note#^id]]` text and is never expanded, so embeds cannot
 * form a cycle.
 *
 * @example
 * body.replaceChildren(renderEmbeddedBlock(resolution.block, store.getState()));
 */
export function renderEmbeddedBlock(block: BlockJson, state: RendererState): HTMLElement {
  const container = document.createElement("div");
  try {
    const node = productSchema.nodeFromJSON(staticBlock(block));
    container.append(DOMSerializer.fromSchema(productSchema).serializeNode(node));
  } catch (error) {
    console.error("embedded block failed to render", error);
    container.append(label(t("editor.blockUnavailable")));
    return container;
  }
  makeInert(container);
  paintImages(container, state);
  paintMath(container, state);
  return container;
}
