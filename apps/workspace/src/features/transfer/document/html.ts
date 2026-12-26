import { encodeBase64 } from "@/shared/text/base64";
import type { ExportAsset, ExportBlock, ExportInline } from "./blocks";

/** Scoped under `.skriuw-export` so it cannot restyle the app when printing. */
export const EXPORT_STYLE = `
.skriuw-export{color:#111;background:#fff;font:14px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;max-width:760px;margin:0 auto;padding:32px 24px;overflow-wrap:anywhere}
.skriuw-export h1,.skriuw-export h2,.skriuw-export h3,.skriuw-export h4,.skriuw-export h5,.skriuw-export h6{line-height:1.25;margin:1.4em 0 .5em;break-after:avoid}
.skriuw-export h1{font-size:28px}.skriuw-export h2{font-size:22px}.skriuw-export h3{font-size:18px}
.skriuw-export p{margin:0 0 .8em}
.skriuw-export p:empty::after{content:"\\00a0"}
.skriuw-export pre{background:#f4f4f4;border-radius:6px;padding:10px 12px;white-space:pre-wrap;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace}
.skriuw-export code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:.92em}
.skriuw-export blockquote{margin:0 0 .8em;padding-left:14px;border-left:3px solid #ccc;color:#444}
.skriuw-export table{border-collapse:collapse;width:100%;margin:0 0 1em}
.skriuw-export th,.skriuw-export td{border:1px solid #ccc;padding:6px 8px;text-align:left;vertical-align:top}
.skriuw-export th{background:#f4f4f4}
.skriuw-export img{max-width:100%;height:auto}
.skriuw-export figure{margin:0 0 1em;break-inside:avoid}
.skriuw-export .math-block{margin:0 0 1em;text-align:center;overflow-x:auto}
.skriuw-export .checklist{list-style:none;padding-left:4px}
.skriuw-export .toggle{margin:0 0 .8em}
.skriuw-export .placeholder{color:#666;font-style:italic}
.skriuw-export .page-break{break-before:page}
`;

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function image(asset: ExportAsset, alt: string, width: number | null): string {
  const shown = width ?? asset.width;
  const size = shown > 0 ? ` width="${Math.round(shown)}"` : "";
  return `<img src="data:${asset.mimeType};base64,${encodeBase64(asset.bytes)}" alt="${escapeHtml(alt)}"${size}>`;
}

function textHtml(inline: Extract<ExportInline, { kind: "text" }>): string {
  const { style } = inline;
  let html = escapeHtml(inline.text);
  if (style.code) html = `<code>${html}</code>`;
  if (style.bold) html = `<strong>${html}</strong>`;
  if (style.italic) html = `<em>${html}</em>`;
  if (style.strike) html = `<s>${html}</s>`;
  if (style.underline) html = `<u>${html}</u>`;
  if (style.highlight !== null) html = `<mark style="background:${style.highlight}">${html}</mark>`;
  if (style.link !== null) html = `<a href="${escapeHtml(style.link)}">${html}</a>`;
  return html;
}

function inlineHtml(inline: ExportInline): string {
  if (inline.kind === "text") return textHtml(inline);
  if (inline.kind === "break") return "<br>";
  if (inline.kind === "image") return image(inline.asset, inline.alt, inline.width);
  return inline.mathml ?? `<code>${escapeHtml(inline.tex)}</code>`;
}

function inlinesHtml(inlines: readonly ExportInline[]): string {
  return inlines.map(inlineHtml).join("");
}

function blockHtml(block: ExportBlock): string {
  switch (block.kind) {
    case "paragraph": {
      const align = block.align === "left" ? "" : ` style="text-align:${block.align}"`;
      return `<p${align}>${inlinesHtml(block.inlines)}</p>`;
    }
    case "heading": {
      const align = block.align === "left" ? "" : ` style="text-align:${block.align}"`;
      return `<h${block.level}${align}>${inlinesHtml(block.inlines)}</h${block.level}>`;
    }
    case "code":
      return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
    case "list": {
      const items = block.items.map((item) => `<li>${blocksHtml(item)}</li>`).join("");
      return block.ordered ? `<ol start="${block.start}">${items}</ol>` : `<ul>${items}</ul>`;
    }
    case "checklist": {
      const items = block.items
        .map((item) => `<li>${item.checked ? "☑" : "☐"} ${blocksHtml(item.blocks)}</li>`)
        .join("");
      return `<ul class="checklist">${items}</ul>`;
    }
    case "quote":
      return `<blockquote>${blocksHtml(block.blocks)}</blockquote>`;
    case "toggle":
      return `<div class="toggle">${blocksHtml(block.blocks)}</div>`;
    case "table": {
      const rows = block.rows
        .map((row) => {
          const cells = row
            .map((cell) => {
              const tag = cell.header ? "th" : "td";
              const spans = `${cell.colspan > 1 ? ` colspan="${cell.colspan}"` : ""}${cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : ""}`;
              return `<${tag}${spans}>${blocksHtml(cell.blocks)}</${tag}>`;
            })
            .join("");
          return `<tr>${cells}</tr>`;
        })
        .join("");
      return `<table><tbody>${rows}</tbody></table>`;
    }
    case "figure":
      return `<figure>${image(block.asset, block.alt, null)}</figure>`;
    case "math":
      return `<div class="math-block">${block.mathml ?? `<pre><code>${escapeHtml(block.tex)}</code></pre>`}</div>`;
    case "placeholder":
      return `<p class="placeholder">${escapeHtml(block.text)}</p>`;
    case "rule":
      return "<hr>";
    case "pageBreak":
      return '<div class="page-break"></div>';
  }
}

/**
 * @name blocksHtml
 * @description The HTML of exported blocks, with pictures inlined as data URLs
 * and math as MathML, so it needs no other file.
 *
 * @example
 * const body = blocksHtml(blocks);
 */
export function blocksHtml(blocks: readonly ExportBlock[]): string {
  return blocks.map(blockHtml).join("\n");
}

/**
 * @name htmlDocument
 * @description A self-contained HTML file around exported blocks.
 *
 * @example
 * const file = htmlDocument("Trip notes", blocks);
 */
export function htmlDocument(title: string, blocks: readonly ExportBlock[]): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>${escapeHtml(title)}</title>
<style>body{margin:0;background:#fff}${EXPORT_STYLE}</style>
</head>
<body>
<article class="skriuw-export">
${blocksHtml(blocks)}
</article>
</body>
</html>
`;
}
