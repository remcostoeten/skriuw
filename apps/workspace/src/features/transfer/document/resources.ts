import type { RendererStore } from "@skriuw/renderer-core/store/types";
import { renderMermaidSvg, type MermaidRenderResult } from "@/features/editor/diagrams";
import { loadExcalidraw, readStoredExcalidrawScene } from "@/features/editor/drawings";
import { mathMacrosFromSettings, renderMath } from "@/features/editor/math";
import { readNoteImageBlob } from "@/platform/runtime/commands";
import type { ExportAsset, ExportResources } from "./blocks";

const PAPER_PALETTE = {
  bg: "#ffffff",
  fg: "#111111",
  line: "#555555",
  accent: "#111111",
  muted: "#666666",
  surface: "#f6f6f6",
  border: "#d0d0d0",
};
const RASTER_SCALE = 2;
const DEFAULT_SIZE = 600;

function svgAsset(svg: string, width: number, height: number): ExportAsset {
  const namespaced = svg.includes("xmlns=")
    ? svg
    : svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"');
  return {
    mimeType: "image/svg+xml",
    bytes: new TextEncoder().encode(namespaced),
    width,
    height,
  };
}

function loadImage(asset: ExportAsset): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([asset.bytes.slice()], { type: asset.mimeType }));
  const element = new Image();
  return new Promise((resolve, reject) => {
    element.onload = () => {
      URL.revokeObjectURL(url);
      resolve(element);
    };
    element.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("image could not be decoded"));
    };
    element.src = url;
  });
}

/**
 * @name rasterizeAsset
 * @description Draws a picture onto a white canvas and returns it as PNG, for
 * formats Word cannot read. Null when it cannot be drawn.
 *
 * @example
 * const png = await rasterizeAsset(diagram);
 */
export async function rasterizeAsset(asset: ExportAsset): Promise<ExportAsset | null> {
  try {
    const source = await loadImage(asset);
    const width = asset.width || source.naturalWidth || DEFAULT_SIZE;
    const height = asset.height || source.naturalHeight || DEFAULT_SIZE;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * RASTER_SCALE);
    canvas.height = Math.round(height * RASTER_SCALE);
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return null;
    return {
      mimeType: "image/png",
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width,
      height,
    };
  } catch (error) {
    console.warn("export rasterizing failed", error);
    return null;
  }
}

async function storedImage(store: RendererStore, refId: string): Promise<ExportAsset | null> {
  const image = store.getState().images.get(refId);
  if (!image) return null;
  try {
    const buffer = await readNoteImageBlob(image.contentHash, image.mimeType);
    const asset = {
      mimeType: image.mimeType,
      bytes: new Uint8Array(buffer),
      width: 0,
      height: 0,
    };
    if (!image.mimeType.startsWith("image/")) return asset;
    const decoded = await loadImage(asset);
    return { ...asset, width: decoded.naturalWidth, height: decoded.naturalHeight };
  } catch (error) {
    console.warn("export could not read an image", error);
    return null;
  }
}

async function diagramAsset(source: string): Promise<ExportAsset | null> {
  const result: MermaidRenderResult = await renderMermaidSvg(source, PAPER_PALETTE, {
    animate: false,
    font: "Arial",
  });
  return result.ok ? svgAsset(result.svg, result.width, result.height) : null;
}

async function drawingAsset(source: string): Promise<ExportAsset | null> {
  const scene = readStoredExcalidrawScene(source);
  if (scene === null) return null;
  try {
    const excalidraw = await loadExcalidraw();
    const restored = excalidraw.restore(JSON.parse(source), null, null);
    const svg = await excalidraw.exportToSvg({
      elements: restored.elements,
      appState: { ...restored.appState, exportBackground: false, exportWithDarkMode: false },
      files: restored.files,
      exportPadding: 16,
    });
    return svgAsset(
      new XMLSerializer().serializeToString(svg),
      Number.parseFloat(svg.getAttribute("width") ?? "") || DEFAULT_SIZE,
      Number.parseFloat(svg.getAttribute("height") ?? "") || DEFAULT_SIZE,
    );
  } catch (error) {
    console.warn("export could not draw a drawing", error);
    return null;
  }
}

/**
 * @name exportResources
 * @description Reads stored images and renders math, diagrams and drawings for
 * an export, in the light palette paper expects.
 *
 * @example
 * const blocks = await documentBlocks(record.documentJson, exportResources(store));
 */
export function exportResources(store: RendererStore): ExportResources {
  const images = new Map<string, Promise<ExportAsset | null>>();
  return {
    image(refId) {
      const cached = images.get(refId) ?? storedImage(store, refId);
      images.set(refId, cached);
      return cached;
    },
    async math(tex, display) {
      const macros = mathMacrosFromSettings(store.getState().settings);
      const result = await renderMath(tex, display, null, macros);
      // KaTeX writes HTML and MathML; a file only needs the self-contained MathML.
      return result.ok ? (/<math[\s\S]*<\/math>/.exec(result.html)?.[0] ?? null) : null;
    },
    diagram: diagramAsset,
    drawing: drawingAsset,
  };
}
