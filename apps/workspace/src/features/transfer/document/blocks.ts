import type { Mark, Node as ProseMirrorNode } from "prosemirror-model";
import { isRenderableMermaidFence, serializeMermaidFlowchart } from "@/features/editor/diagrams";
import { highlightColors } from "@/features/editor/schema";
import { calloutLabel } from "@/features/editor/schema/callouts";
import { blockEmbedSyntax } from "@skriuw/renderer-core/references/block-anchors";

/** A picture ready to embed: image bytes, or UTF-8 SVG source. */
export type ExportAsset = {
  mimeType: string;
  bytes: Uint8Array;
  width: number;
  height: number;
};

export type InlineStyle = {
  bold: boolean;
  italic: boolean;
  code: boolean;
  strike: boolean;
  underline: boolean;
  highlight: string | null;
  link: string | null;
};

export type ExportInline =
  | { kind: "text"; text: string; style: InlineStyle }
  | { kind: "break" }
  | { kind: "image"; asset: ExportAsset; alt: string; width: number | null }
  | { kind: "math"; tex: string; mathml: string | null };

export type ExportAlign = "left" | "center" | "right";

export type ExportCell = {
  header: boolean;
  colspan: number;
  rowspan: number;
  blocks: ExportBlock[];
};

export type ExportBlock =
  | { kind: "paragraph"; inlines: ExportInline[]; align: ExportAlign }
  | { kind: "heading"; level: number; inlines: ExportInline[]; align: ExportAlign }
  | { kind: "code"; text: string }
  | { kind: "list"; ordered: boolean; start: number; items: ExportBlock[][] }
  | { kind: "checklist"; items: { checked: boolean; blocks: ExportBlock[] }[] }
  | { kind: "quote"; blocks: ExportBlock[] }
  | { kind: "toggle"; blocks: ExportBlock[] }
  | { kind: "table"; rows: ExportCell[][] }
  | { kind: "figure"; asset: ExportAsset; alt: string }
  | { kind: "math"; tex: string; mathml: string | null }
  | { kind: "placeholder"; text: string }
  | { kind: "rule" }
  | { kind: "pageBreak" };

/** What a document needs from the app: stored bytes and renderers. */
export type ExportResources = {
  image(refId: string): Promise<ExportAsset | null>;
  math(tex: string, display: boolean): Promise<string | null>;
  diagram(source: string): Promise<ExportAsset | null>;
  drawing(scene: string): Promise<ExportAsset | null>;
};

const PLAIN_STYLE: InlineStyle = {
  bold: false,
  italic: false,
  code: false,
  strike: false,
  underline: false,
  highlight: null,
  link: null,
};

const HIGHLIGHT_HEX = new Map<string, string>(Object.entries(highlightColors));

function children(node: ProseMirrorNode): readonly ProseMirrorNode[] {
  return node.content.content;
}

function alignOf(node: ProseMirrorNode): ExportAlign {
  const value = node.attrs.textAlign;
  return value === "center" || value === "right" ? value : "left";
}

function safeLink(href: string): string | null {
  // Only schemes a reader can follow without running anything.
  return /^(https?:|mailto:)/i.test(href) ? href : null;
}

function styleOf(marks: readonly Mark[]): InlineStyle {
  const style = { ...PLAIN_STYLE };
  for (const mark of marks) {
    const name = mark.type.name;
    if (name === "strong") style.bold = true;
    else if (name === "em") style.italic = true;
    else if (name === "code") style.code = true;
    else if (name === "strikethrough") style.strike = true;
    else if (name === "underline") style.underline = true;
    else if (name === "highlight") {
      style.highlight = HIGHLIGHT_HEX.get(String(mark.attrs.color)) ?? highlightColors.yellow;
    } else if (name === "link") style.link = safeLink(String(mark.attrs.href));
  }
  return style;
}

function textInline(text: string, style: InlineStyle = PLAIN_STYLE): ExportInline {
  return { kind: "text", text, style };
}

function mentionText(node: ProseMirrorNode): string {
  const label = String(node.attrs.label ?? "");
  if (node.type.name === "tag_ref") return `#${label}`;
  if (node.attrs.kind === "person") return `$${label}`;
  return label || String(node.attrs.id ?? "");
}

async function inlineOf(node: ProseMirrorNode, resources: ExportResources): Promise<ExportInline> {
  switch (node.type.name) {
    case "hard_break":
      return { kind: "break" };
    case "tag_ref":
    case "mention_ref":
      return textInline(mentionText(node), styleOf(node.marks));
    case "footnote_ref":
      return textInline(`[${String(node.attrs.label)}]`, styleOf(node.marks));
    case "math_inline": {
      const tex = String(node.attrs.tex);
      return { kind: "math", tex, mathml: await resources.math(tex, false) };
    }
    case "image_ref": {
      const alt = String(node.attrs.alt ?? "");
      const asset = await resources.image(String(node.attrs.id));
      if (asset === null) return textInline(`[Missing image${alt ? `: ${alt}` : ""}]`);
      const width = Number(node.attrs.width) || null;
      return { kind: "image", asset, alt, width };
    }
    case "image":
      return textInline(String(node.attrs.alt || "Remote image"), {
        ...PLAIN_STYLE,
        link: safeLink(String(node.attrs.src ?? "")),
      });
    default:
      return textInline(node.textContent, styleOf(node.marks));
  }
}

async function inlinesOf(
  node: ProseMirrorNode,
  resources: ExportResources,
): Promise<ExportInline[]> {
  const inlines: ExportInline[] = [];
  for (const child of children(node)) inlines.push(await inlineOf(child, resources));
  return inlines;
}

async function codeBlockOf(
  node: ProseMirrorNode,
  resources: ExportResources,
): Promise<ExportBlock> {
  const text = node.textContent;
  if (isRenderableMermaidFence(String(node.attrs.params ?? ""), text)) {
    const asset = await resources.diagram(text);
    if (asset !== null) return { kind: "figure", asset, alt: "Diagram" };
  }
  return { kind: "code", text };
}

async function mediaBlockOf(
  node: ProseMirrorNode,
  resources: ExportResources,
): Promise<ExportBlock> {
  const title = String(node.attrs.title || node.attrs.src || "Untitled");
  const refId = String(node.attrs.refId ?? "");
  const asset = refId ? await resources.image(refId) : null;
  if (asset !== null && asset.mimeType.startsWith("image/")) {
    return { kind: "figure", asset, alt: title };
  }
  const kind = node.attrs.kind;
  const label = kind === "audio" ? "Audio" : kind === "file" ? "File" : "Video";
  return { kind: "placeholder", text: `${label}: ${title}` };
}

async function tableBlockOf(
  node: ProseMirrorNode,
  resources: ExportResources,
): Promise<ExportBlock> {
  const rows: ExportCell[][] = [];
  for (const row of children(node)) {
    const cells: ExportCell[] = [];
    for (const cell of children(row)) {
      cells.push({
        header: cell.type.name === "table_header",
        colspan: Number(cell.attrs.colspan) || 1,
        rowspan: Number(cell.attrs.rowspan) || 1,
        blocks: await blocksOf(children(cell), resources),
      });
    }
    rows.push(cells);
  }
  return { kind: "table", rows };
}

function emphasized(inline: ExportInline): ExportInline {
  if (inline.kind !== "text") return inline;
  return { ...inline, style: { ...inline.style, bold: true } };
}

async function calloutBlockOf(
  node: ProseMirrorNode,
  resources: ExportResources,
): Promise<ExportBlock> {
  const [title, ...body] = children(node);
  const written = title ? await inlinesOf(title, resources) : [];
  const inlines =
    written.length > 0 ? written : [textInline(calloutLabel(String(node.attrs.kind)))];
  return {
    kind: "quote",
    blocks: [
      { kind: "paragraph", inlines: inlines.map(emphasized), align: "left" },
      ...(await blocksOf(body, resources)),
    ],
  };
}

async function footnoteBlocksOf(
  node: ProseMirrorNode,
  resources: ExportResources,
): Promise<ExportBlock[]> {
  const marker = textInline(`[${String(node.attrs.label)}] `);
  const blocks = await blocksOf(children(node), resources);
  const [first, ...rest] = blocks;
  if (first?.kind === "paragraph") {
    return [{ ...first, inlines: [marker, ...first.inlines] }, ...rest];
  }
  return [{ kind: "paragraph", inlines: [marker], align: "left" }, ...blocks];
}

async function blockOf(node: ProseMirrorNode, resources: ExportResources): Promise<ExportBlock[]> {
  switch (node.type.name) {
    case "paragraph":
      return [
        { kind: "paragraph", inlines: await inlinesOf(node, resources), align: alignOf(node) },
      ];
    case "heading":
      return [
        {
          kind: "heading",
          level: Math.min(6, Math.max(1, Number(node.attrs.level) || 1)),
          inlines: await inlinesOf(node, resources),
          align: alignOf(node),
        },
      ];
    case "code_block":
      return [await codeBlockOf(node, resources)];
    case "raw_markdown":
      return [{ kind: "code", text: node.textContent }];
    case "bullet_list":
    case "ordered_list": {
      const items: ExportBlock[][] = [];
      for (const item of children(node)) items.push(await blocksOf(children(item), resources));
      const ordered = node.type.name === "ordered_list";
      return [{ kind: "list", ordered, start: Number(node.attrs.order) || 1, items }];
    }
    case "check_list": {
      const items: { checked: boolean; blocks: ExportBlock[] }[] = [];
      for (const item of children(node)) {
        items.push({
          checked: item.attrs.checked === true,
          blocks: await blocksOf(children(item), resources),
        });
      }
      return [{ kind: "checklist", items }];
    }
    case "blockquote":
      return [{ kind: "quote", blocks: await blocksOf(children(node), resources) }];
    case "callout":
      return [await calloutBlockOf(node, resources)];
    case "footnote_def":
      return footnoteBlocksOf(node, resources);
    case "toggle_list": {
      const toggles: ExportBlock[] = [];
      for (const item of children(node)) {
        toggles.push({ kind: "toggle", blocks: await blocksOf(children(item), resources) });
      }
      return toggles;
    }
    case "table":
      return [await tableBlockOf(node, resources)];
    case "math_block": {
      const tex = node.textContent;
      return [{ kind: "math", tex, mathml: await resources.math(tex, true) }];
    }
    case "diagram": {
      const source = serializeMermaidFlowchart(node.attrs.model);
      const asset = await resources.diagram(source);
      if (asset === null) return [{ kind: "code", text: source }];
      return [{ kind: "figure", asset, alt: "Diagram" }];
    }
    case "excalidraw": {
      const asset = await resources.drawing(String(node.attrs.scene));
      if (asset === null) return [{ kind: "placeholder", text: "Drawing" }];
      return [{ kind: "figure", asset, alt: "Drawing" }];
    }
    case "media":
      return [await mediaBlockOf(node, resources)];
    case "database_view":
      return [{ kind: "placeholder", text: "Database view" }];
    case "block_embed": {
      const syntax = blockEmbedSyntax(String(node.attrs.target), String(node.attrs.anchor));
      return [{ kind: "placeholder", text: `Embedded block: ${syntax}` }];
    }
    case "horizontal_rule":
      return [{ kind: "rule" }];
    default:
      return blocksOf(children(node), resources);
  }
}

async function blocksOf(
  nodes: readonly ProseMirrorNode[],
  resources: ExportResources,
): Promise<ExportBlock[]> {
  const blocks: ExportBlock[] = [];
  for (const node of nodes) blocks.push(...(await blockOf(node, resources)));
  return blocks;
}

/**
 * @name documentBlocks
 * @description A note's document as format-neutral blocks, with its images,
 * math, diagrams and drawings already resolved.
 *
 * @example
 * const blocks = await documentBlocks(productSchema.nodeFromJSON(json), resources);
 */
export function documentBlocks(
  document: ProseMirrorNode,
  resources: ExportResources,
): Promise<ExportBlock[]> {
  return blocksOf(children(document), resources);
}
