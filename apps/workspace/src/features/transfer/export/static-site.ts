import { escapeHtml } from "@skriuw/shared/helpers/escape-html";
import type { Mark, Node as ProseMirrorNode } from "prosemirror-model";
import type { DocumentRecord, RendererState } from "@skriuw/renderer-core/store/types";
import { serializeMermaidFlowchart } from "@/features/editor/diagrams";
import { highlightColors } from "@/features/editor/schema";
import { calloutLabel } from "@/features/editor/schema/callouts";
import { parseStoredDocument } from "@/features/editor/schema/stored-document";
import {
  buildImageExportEntries,
  collectImageRefIds,
  imageFileExtension,
  type MarkdownExportEntry,
} from "./entries";
import { SITE_STYLESHEET } from "./static-site-style";

type SiteSource = Pick<
  RendererState,
  "nodes" | "sourceNodes" | "childrenByParent" | "documents" | "images"
>;

export type MathToHtml = (tex: string, displayMode: boolean) => string;

export type StaticSite = {
  folderName: string;
  entries: MarkdownExportEntry[];
  noteCount: number;
  lockedCount: number;
};

type SitePage = {
  id: string;
  kind: "note" | "folder";
  title: string;
  path: string;
  children: SitePage[];
};

type RenderContext = {
  source: SiteSource;
  root: string;
  paths: ReadonlyMap<string, string>;
  renderMath: MathToHtml;
};

const RESERVED_SLUGS = new Set(["index", "images", "style"]);
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com\d|lpt\d)$/;
const SAFE_HREF = /^(https?:|mailto:)/i;
const MAX_SLUG_LENGTH = 80;

function isHighlight(color: string): color is keyof typeof highlightColors {
  return Object.hasOwn(highlightColors, color);
}

function isHidden(source: SiteSource, id: string): boolean {
  return (
    (source.sourceNodes.get(id)?.lockedAt ?? null) !== null ||
    (source.documents.get(id)?.sealed ?? null) !== null
  );
}

function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/^-+|-+$/g, "");
  if (!slug) return "page";
  return WINDOWS_DEVICE_NAME.test(slug) ? `${slug}-page` : slug;
}

function claimSlug(taken: Set<string>, title: string): string {
  const base = slugify(title);
  let candidate = base;
  let counter = 2;
  while (taken.has(candidate) || RESERVED_SLUGS.has(candidate)) {
    candidate = `${base}-${counter}`;
    counter += 1;
  }
  taken.add(candidate);
  return candidate;
}

function relativeHref(root: string, path: string): string {
  return `${root}${path.split("/").map(encodeURIComponent).join("/")}`;
}

function rootPrefix(path: string): string {
  return "../".repeat(path.split("/").length - 1);
}

function displayTitle(title: string): string {
  return title.trim() || "Untitled";
}

function textAlignStyle(node: ProseMirrorNode): string {
  const align = node.attrs.textAlign;
  return align === "center" || align === "right" ? ` style="text-align: ${align}"` : "";
}

function stringAttribute(source: ProseMirrorNode | Mark, name: string): string {
  return String(source.attrs[name] ?? "");
}

function sizeAttribute(node: ProseMirrorNode, name: string, minimum: number): string {
  const value = Number(node.attrs[name]);
  return value > minimum ? ` ${name}="${Math.round(value)}"` : "";
}

function placeholder(label: string): string {
  return `<span class="omitted">${escapeHtml(label)}</span>`;
}

function externalLink(href: string, label: string): string {
  return SAFE_HREF.test(href)
    ? `<a href="${escapeHtml(href)}" rel="noreferrer">${label}</a>`
    : label;
}

function applyMark(html: string, mark: Mark): string {
  switch (mark.type.name) {
    case "strong":
      return `<strong>${html}</strong>`;
    case "em":
      return `<em>${html}</em>`;
    case "code":
      return `<code>${html}</code>`;
    case "strikethrough":
      return `<s>${html}</s>`;
    case "underline":
      return `<u>${html}</u>`;
    case "highlight": {
      const color = stringAttribute(mark, "color");
      const value = highlightColors[isHighlight(color) ? color : "yellow"];
      return `<mark style="background-color: ${value}">${html}</mark>`;
    }
    case "link":
      return externalLink(stringAttribute(mark, "href"), html);
    default:
      return html;
  }
}

function imageSource(context: RenderContext, id: string): string | null {
  const image = context.source.images.get(id);
  return image
    ? relativeHref(context.root, `images/${image.id}.${imageFileExtension(image.mimeType)}`)
    : null;
}

function renderMention(node: ProseMirrorNode, context: RenderContext): string {
  const kind = stringAttribute(node, "kind");
  const id = stringAttribute(node, "id");
  const label = stringAttribute(node, "label");
  if (kind === "note") {
    if (isHidden(context.source, id)) return placeholder("Locked note");
    const title = context.source.nodes.get(id)?.title ?? label;
    const path = context.paths.get(id);
    const text = escapeHtml(displayTitle(title));
    return path === undefined
      ? `<span class="mention">${text}</span>`
      : `<a class="mention" href="${escapeHtml(relativeHref(context.root, path))}">${text}</a>`;
  }
  const fallback = kind === "day" ? id : kind === "event" ? "Event" : "";
  return `<span class="mention">${escapeHtml(label || fallback)}</span>`;
}

function renderImage(node: ProseMirrorNode, context: RenderContext): string {
  const source = imageSource(context, stringAttribute(node, "id"));
  const alt = stringAttribute(node, "alt");
  if (source === null) return placeholder(alt || "Image not included");
  const size = `${sizeAttribute(node, "width", 0)}${sizeAttribute(node, "height", 0)}`;
  return `<img src="${escapeHtml(source)}" alt="${escapeHtml(alt)}"${size} loading="lazy">`;
}

function renderMedia(node: ProseMirrorNode, context: RenderContext): string {
  const kind = stringAttribute(node, "kind");
  const src = stringAttribute(node, "src");
  const title = stringAttribute(node, "title");
  const local = imageSource(context, stringAttribute(node, "refId"));
  if (local !== null && (kind === "video" || kind === "audio")) {
    return `<${kind} controls preload="metadata" src="${escapeHtml(local)}"></${kind}>\n`;
  }
  if (local !== null) {
    return `<p><a href="${escapeHtml(local)}" download>${escapeHtml(title || "File")}</a></p>\n`;
  }
  const label = escapeHtml(title || src || "Media");
  return SAFE_HREF.test(src)
    ? `<p>${externalLink(src, label)}</p>\n`
    : `<p>${placeholder("Media not included")}</p>\n`;
}

function renderCheckItem(node: ProseMirrorNode, context: RenderContext): string {
  const done = node.attrs.checked === true;
  const box = `<input type="checkbox" disabled${done ? " checked" : ""} aria-label="${done ? "Done" : "Not done"}">`;
  return `<li>${box}<div>${renderChildren(node, context)}</div></li>\n`;
}

function renderTableCell(node: ProseMirrorNode, tag: "td" | "th", context: RenderContext): string {
  const spans = `${sizeAttribute(node, "colspan", 1)}${sizeAttribute(node, "rowspan", 1)}`;
  return `<${tag}${spans}>${renderChildren(node, context)}</${tag}>`;
}

function renderToggleItem(node: ProseMirrorNode, context: RenderContext): string {
  const [summary, ...body] = node.content.content;
  const label =
    summary?.type.name === "paragraph"
      ? renderChildren(summary, context)
      : summary
        ? renderNode(summary, context)
        : "";
  const open = node.attrs.open === false ? "" : " open";
  const rest = body.map((child) => renderNode(child, context)).join("");
  return `<li><details${open}><summary>${label}</summary>\n${rest}</details></li>\n`;
}

function renderCallout(node: ProseMirrorNode, context: RenderContext): string {
  const [title, ...body] = node.content.content;
  const written = title ? renderChildren(title, context) : "";
  const label = written || escapeHtml(calloutLabel(stringAttribute(node, "kind")));
  const rest = body.map((child) => renderNode(child, context)).join("");
  return `<blockquote>\n<p><strong>${label}</strong></p>\n${rest}</blockquote>\n`;
}

function renderEmbed(node: ProseMirrorNode, context: RenderContext): string {
  const noteId = stringAttribute(node, "noteId");
  const path = context.paths.get(noteId);
  if (path === undefined) return `<p>${placeholder("Embedded block not included")}</p>\n`;
  const title = displayTitle(context.source.nodes.get(noteId)?.title ?? "");
  return `<p><a class="mention" href="${escapeHtml(relativeHref(context.root, path))}">${escapeHtml(title)}</a></p>\n`;
}

function renderNode(node: ProseMirrorNode, context: RenderContext): string {
  if (node.isText) return node.marks.reduceRight(applyMark, escapeHtml(node.text ?? ""));
  switch (node.type.name) {
    case "paragraph":
      return `<p${textAlignStyle(node)}>${renderChildren(node, context)}</p>\n`;
    case "heading": {
      const level = Math.min(6, Math.max(1, Math.floor(Number(node.attrs.level) || 1)));
      return `<h${level}${textAlignStyle(node)}>${renderChildren(node, context)}</h${level}>\n`;
    }
    case "blockquote":
      return `<blockquote>\n${renderChildren(node, context)}</blockquote>\n`;
    case "horizontal_rule":
      return "<hr>\n";
    case "callout":
      return renderCallout(node, context);
    case "footnote_ref":
      return `<sup>${escapeHtml(stringAttribute(node, "label"))}</sup>`;
    case "footnote_def":
      return `<div class="footnote">\n<sup>${escapeHtml(stringAttribute(node, "label"))}</sup>\n${renderChildren(node, context)}</div>\n`;
    case "block_embed":
      return renderEmbed(node, context);
    case "hard_break":
      return "<br>";
    case "bullet_list":
      return `<ul>\n${renderChildren(node, context)}</ul>\n`;
    case "ordered_list": {
      const order = Math.floor(Number(node.attrs.order) || 1);
      const start = order === 1 ? "" : ` start="${order}"`;
      return `<ol${start}>\n${renderChildren(node, context)}</ol>\n`;
    }
    case "list_item":
      return `<li>${renderChildren(node, context)}</li>\n`;
    case "check_list":
      return `<ul class="checks">\n${renderChildren(node, context)}</ul>\n`;
    case "check_item":
      return renderCheckItem(node, context);
    case "toggle_list":
      return `<ul class="toggles">\n${renderChildren(node, context)}</ul>\n`;
    case "toggle_item":
      return renderToggleItem(node, context);
    case "code_block": {
      const language = stringAttribute(node, "params").split(/\s+/)[0] ?? "";
      const attribute = language ? ` class="language-${escapeHtml(language)}"` : "";
      return `<pre><code${attribute}>${escapeHtml(node.textContent)}</code></pre>\n`;
    }
    case "raw_markdown":
      return `<pre class="source"><code>${escapeHtml(node.textContent)}</code></pre>\n`;
    case "diagram":
      return `<pre class="source"><code class="language-mermaid">${escapeHtml(serializeMermaidFlowchart(node.attrs.model))}</code></pre>\n`;
    case "excalidraw":
      return `<p>${placeholder("Drawing not included")}</p>\n`;
    case "database_view":
      return `<p>${placeholder("Database view not included")}</p>\n`;
    case "math_block":
      return `<div class="math">${context.renderMath(node.textContent, true)}</div>\n`;
    case "math_inline":
      return context.renderMath(stringAttribute(node, "tex"), false);
    case "tag_ref":
      return `<span class="tag">#${escapeHtml(stringAttribute(node, "label"))}</span>`;
    case "mention_ref":
      return renderMention(node, context);
    case "image_ref":
      return renderImage(node, context);
    case "image":
      return placeholder(stringAttribute(node, "alt") || "Remote image not included");
    case "media":
      return renderMedia(node, context);
    case "table":
      return `<div class="table"><table><tbody>\n${renderChildren(node, context)}</tbody></table></div>\n`;
    case "table_row":
      return `<tr>${renderChildren(node, context)}</tr>\n`;
    case "table_cell":
      return renderTableCell(node, "td", context);
    case "table_header":
      return renderTableCell(node, "th", context);
    default:
      return renderChildren(node, context);
  }
}

function renderChildren(node: ProseMirrorNode, context: RenderContext): string {
  return node.content.content.map((child) => renderNode(child, context)).join("");
}

function parseDocument(record: DocumentRecord | undefined): ProseMirrorNode | null {
  try {
    return parseStoredDocument(record?.documentJson);
  } catch {
    return null;
  }
}

function htmlPage(title: string, root: string, navigation: string, body: string): string {
  return `<!doctype html>
<html lang="und">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="${root}style.css">
</head>
<body>
${navigation}<main>
${body}</main>
</body>
</html>
`;
}

function breadcrumbs(trail: readonly SitePage[], root: string): string {
  if (trail.length === 0) return "";
  const links = trail.map(
    (page) =>
      `<li><a href="${escapeHtml(relativeHref(root, page.path))}">${escapeHtml(page.title)}</a></li>`,
  );
  return `<nav aria-label="Breadcrumb"><ol>${links.join("")}</ol></nav>\n`;
}

function folderBody(folder: SitePage, root: string): string {
  const items = folder.children.map((child) => {
    const suffix = child.kind === "folder" ? "/" : "";
    return `<li class="${child.kind}"><a href="${escapeHtml(relativeHref(root, child.path))}">${escapeHtml(child.title)}${suffix}</a></li>`;
  });
  const list =
    items.length > 0
      ? `<ul class="pages">\n${items.join("\n")}\n</ul>\n`
      : "<p>Nothing here.</p>\n";
  return `<h1>${escapeHtml(folder.title)}</h1>\n${list}`;
}

function noteBody(page: SitePage, context: RenderContext): string {
  const record = context.source.documents.get(page.id);
  const heading = `<h1>${escapeHtml(page.title)}</h1>\n`;
  const doc = parseDocument(record);
  if (!doc) {
    return `${heading}<pre class="source"><code>${escapeHtml(record?.markdown ?? "")}</code></pre>\n`;
  }
  const first = doc.firstChild;
  const titled =
    first?.type.name === "heading" &&
    Number(first.attrs.level) === 1 &&
    first.textContent.trim() === page.title;
  return `${titled ? "" : heading}${renderChildren(doc, context)}`;
}

/**
 * @name buildStaticSite
 * @description Plans a folder as a self-contained static website: one HTML
 * page per note, one index per folder, a shared stylesheet, and copies of the
 * images and media the published notes embed. Locked notes and folders are
 * left out entirely, and links to them do not reveal their titles. Returns
 * null when the folder is missing or locked.
 * @example
 * const site = buildStaticSite(store.getState(), folderId, renderMath);
 */
export function buildStaticSite(
  source: SiteSource,
  folderId: string,
  renderMath: MathToHtml,
): StaticSite | null {
  const folder = source.nodes.get(folderId);
  if (folder?.kind !== "folder" || isHidden(source, folderId)) return null;

  const paths = new Map<string, string>();
  let lockedCount = 0;

  function plan(parentId: string, prefix: string): SitePage[] {
    const taken = new Set<string>();
    const pages: SitePage[] = [];
    for (const id of source.childrenByParent.get(parentId) ?? []) {
      const node = source.nodes.get(id);
      if (!node) continue;
      if (isHidden(source, id)) {
        lockedCount += 1;
        continue;
      }
      const slug = claimSlug(taken, node.title);
      const title = displayTitle(node.title);
      if (node.kind === "folder") {
        const path = `${prefix}${slug}/index.html`;
        pages.push({ id, kind: "folder", title, path, children: plan(id, `${prefix}${slug}/`) });
      } else {
        const path = `${prefix}${slug}.html`;
        paths.set(id, path);
        pages.push({ id, kind: "note", title, path, children: [] });
      }
    }
    return pages;
  }

  const rootPage: SitePage = {
    id: folderId,
    kind: "folder",
    title: displayTitle(folder.title),
    path: "index.html",
    children: plan(folderId, ""),
  };

  const entries: MarkdownExportEntry[] = [
    { relativePath: "style.css", kind: "note", markdown: SITE_STYLESHEET },
  ];
  const imageIds = new Set<string>();

  function write(page: SitePage, trail: readonly SitePage[]): void {
    const root = rootPrefix(page.path);
    const context: RenderContext = { source, root, paths, renderMath };
    const body = page.kind === "folder" ? folderBody(page, root) : noteBody(page, context);
    entries.push({
      relativePath: page.path,
      kind: "note",
      markdown: htmlPage(page.title, root, breadcrumbs(trail, root), body),
    });
    if (page.kind === "note") {
      for (const id of collectImageRefIds(source.documents.get(page.id)?.documentJson)) {
        imageIds.add(id);
      }
    }
    for (const child of page.children) write(child, [...trail, page]);
  }

  write(rootPage, []);
  entries.push(...buildImageExportEntries(source.images, [...imageIds], "", new Set()));

  return {
    folderName: `${slugify(folder.title)}-site`,
    entries,
    noteCount: paths.size,
    lockedCount,
  };
}
