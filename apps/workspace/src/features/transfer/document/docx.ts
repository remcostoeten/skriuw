import type { ExportAlign, ExportAsset, ExportBlock, ExportInline, InlineStyle } from "./blocks";
import { escapeXml, mathmlToOmml } from "./omml";
import { zipStore, type ZipEntry } from "./zip";

/** Turns a picture Word cannot read (SVG, WebP) into a PNG, or null. */
export type Rasterize = (asset: ExportAsset) => Promise<ExportAsset | null>;

const EMU_PER_PIXEL = 9525;
const MAX_PICTURE_WIDTH = 600;
const INDENT = 720;
const MAX_LIST_LEVEL = 8;
const BULLET_NUMBERING = 1;
const ORDERED_ABSTRACT = 2;
const WORD_FORMATS = new Map([
  ["image/png", "png"],
  ["image/jpeg", "jpg"],
  ["image/gif", "gif"],
]);

const NAMESPACES = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
].join(" ");

const RELATION = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

type ParagraphOptions = {
  style?: string;
  align?: ExportAlign;
  indent?: number;
  numbering?: { id: number; level: number };
};

type Builder = {
  rasterize: Rasterize;
  media: ZipEntry[];
  relations: string[];
  orderedLists: { id: number; level: number; start: number }[];
  nextRelation: number;
  nextPicture: number;
};

function relation(builder: Builder, type: string, target: string, external: boolean): string {
  const id = `rId${builder.nextRelation}`;
  builder.nextRelation += 1;
  const mode = external ? ' TargetMode="External"' : "";
  builder.relations.push(
    `<Relationship Id="${id}" Type="${RELATION}/${type}" Target="${escapeXml(target)}"${mode}/>`,
  );
  return id;
}

function paragraph(runs: string, options: ParagraphOptions = {}): string {
  const properties = [
    options.style ? `<w:pStyle w:val="${options.style}"/>` : "",
    options.numbering
      ? `<w:numPr><w:ilvl w:val="${options.numbering.level}"/><w:numId w:val="${options.numbering.id}"/></w:numPr>`
      : "",
    options.indent ? `<w:ind w:left="${options.indent}"/>` : "",
    options.align && options.align !== "left" ? `<w:jc w:val="${options.align}"/>` : "",
  ].join("");
  return `<w:p>${properties ? `<w:pPr>${properties}</w:pPr>` : ""}${runs}</w:p>`;
}

function textRun(text: string, style: InlineStyle | null): string {
  const properties = style
    ? [
        style.link ? '<w:rStyle w:val="Hyperlink"/>' : "",
        style.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/>' : "",
        style.bold ? "<w:b/>" : "",
        style.italic ? "<w:i/>" : "",
        style.strike ? "<w:strike/>" : "",
        style.underline ? '<w:u w:val="single"/>' : "",
        style.highlight
          ? `<w:shd w:val="clear" w:color="auto" w:fill="${style.highlight.slice(1)}"/>`
          : "",
      ].join("")
    : "";
  const body = text
    .split("\n")
    .map((line) => `<w:t xml:space="preserve">${escapeXml(line)}</w:t>`)
    .join("<w:br/>");
  return `<w:r>${properties ? `<w:rPr>${properties}</w:rPr>` : ""}${body}</w:r>`;
}

async function pictureRun(
  builder: Builder,
  asset: ExportAsset,
  alt: string,
  requestedWidth: number | null,
): Promise<string> {
  const readable = WORD_FORMATS.has(asset.mimeType) ? asset : await builder.rasterize(asset);
  const extension = readable ? WORD_FORMATS.get(readable.mimeType) : undefined;
  if (!readable || !extension) return textRun(`[Image${alt ? `: ${alt}` : ""}]`, null);
  const index = builder.nextPicture;
  builder.nextPicture += 1;
  const name = `image${index}.${extension}`;
  builder.media.push({ name: `word/media/${name}`, data: readable.bytes });
  const id = relation(builder, "image", `media/${name}`, false);
  const natural = asset.width > 0 ? asset.width : MAX_PICTURE_WIDTH;
  const ratio = asset.width > 0 && asset.height > 0 ? asset.height / asset.width : 0.75;
  const width = Math.min(MAX_PICTURE_WIDTH, requestedWidth ?? natural);
  const cx = Math.round(width * EMU_PER_PIXEL);
  const cy = Math.round(width * ratio * EMU_PER_PIXEL);
  const label = escapeXml(alt || name);
  return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${index}" name="${name}" descr="${label}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${index}" name="${name}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

async function inlineRuns(builder: Builder, inlines: readonly ExportInline[]): Promise<string> {
  let runs = "";
  for (const inline of inlines) {
    if (inline.kind === "break") runs += "<w:r><w:br/></w:r>";
    else if (inline.kind === "image") {
      runs += await pictureRun(builder, inline.asset, inline.alt, inline.width);
    } else if (inline.kind === "math") {
      runs += inline.mathml ? mathmlToOmml(inline.mathml) : textRun(`$${inline.tex}$`, null);
    } else if (inline.style.link) {
      const id = relation(builder, "hyperlink", inline.style.link, true);
      runs += `<w:hyperlink r:id="${id}">${textRun(inline.text, inline.style)}</w:hyperlink>`;
    } else runs += textRun(inline.text, inline.style);
  }
  return runs;
}

async function itemXml(
  builder: Builder,
  blocks: readonly ExportBlock[],
  numbering: { id: number; level: number } | null,
  prefix: string,
  depth: number,
): Promise<string> {
  const [first, ...rest] = blocks;
  const indent = INDENT * (depth + 1);
  let xml = "";
  if (first?.kind === "paragraph") {
    const runs = (prefix ? textRun(prefix, null) : "") + (await inlineRuns(builder, first.inlines));
    xml += paragraph(runs, numbering ? { style: "ListParagraph", numbering } : { indent });
  } else {
    xml += paragraph(prefix ? textRun(prefix, null) : "", numbering ? { numbering } : { indent });
    if (first) xml += await blockXml(builder, first, depth + 1);
  }
  for (const block of rest) xml += await blockXml(builder, block, depth + 1);
  return xml;
}

async function tableXml(
  builder: Builder,
  block: Extract<ExportBlock, { kind: "table" }>,
): Promise<string> {
  const columns = Math.max(
    1,
    ...block.rows.map((row) => row.reduce((total, cell) => total + cell.colspan, 0)),
  );
  let rows = "";
  for (const row of block.rows) {
    let cells = "";
    for (const cell of row) {
      let content = "";
      for (const child of cell.blocks) content += await blockXml(builder, child, 0);
      const span = cell.colspan > 1 ? `<w:gridSpan w:val="${cell.colspan}"/>` : "";
      const shade = cell.header ? '<w:shd w:val="clear" w:color="auto" w:fill="F4F4F4"/>' : "";
      // A cell has to end with a paragraph.
      const tail = content.endsWith("</w:p>") ? "" : paragraph("");
      cells += `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/>${span}${shade}</w:tcPr>${content}${tail}</w:tc>`;
    }
    rows += `<w:tr>${cells}</w:tr>`;
  }
  const borders = ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:color="CCCCCC"/>`)
    .join("");
  const grid = '<w:gridCol w:w="2000"/>'.repeat(columns);
  return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${rows}</w:tbl>${paragraph("")}`;
}

async function blockXml(builder: Builder, block: ExportBlock, depth: number): Promise<string> {
  const indent = depth > 0 ? INDENT * depth : undefined;
  switch (block.kind) {
    case "paragraph":
      return paragraph(await inlineRuns(builder, block.inlines), { align: block.align, indent });
    case "heading":
      return paragraph(await inlineRuns(builder, block.inlines), {
        style: `Heading${block.level}`,
        align: block.align,
        indent,
      });
    case "code":
      return paragraph(textRun(block.text, null), { style: "Code", indent });
    case "list": {
      const level = Math.min(MAX_LIST_LEVEL, depth);
      let id = BULLET_NUMBERING;
      if (block.ordered) {
        id = ORDERED_ABSTRACT + builder.orderedLists.length;
        builder.orderedLists.push({ id, level, start: block.start });
      }
      let xml = "";
      for (const item of block.items) {
        xml += await itemXml(builder, item, { id, level }, "", depth);
      }
      return xml;
    }
    case "checklist": {
      let xml = "";
      for (const item of block.items) {
        xml += await itemXml(builder, item.blocks, null, item.checked ? "☑ " : "☐ ", depth);
      }
      return xml;
    }
    case "quote": {
      let xml = "";
      for (const child of block.blocks) {
        xml +=
          child.kind === "paragraph"
            ? paragraph(await inlineRuns(builder, child.inlines), { style: "Quote" })
            : await blockXml(builder, child, depth + 1);
      }
      return xml;
    }
    case "toggle": {
      let xml = "";
      for (const [index, child] of block.blocks.entries()) {
        xml += await blockXml(builder, child, index === 0 ? depth : depth + 1);
      }
      return xml;
    }
    case "table":
      return tableXml(builder, block);
    case "figure":
      return paragraph(await pictureRun(builder, block.asset, block.alt, null), { indent });
    case "math":
      return block.mathml
        ? paragraph(`<m:oMathPara>${mathmlToOmml(block.mathml)}</m:oMathPara>`)
        : paragraph(textRun(block.tex, null), { style: "Code", indent });
    case "placeholder":
      return paragraph(textRun(`[${block.text}]`, null), { indent });
    case "rule":
      return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CCCCCC"/></w:pBdr></w:pPr></w:p>';
    case "pageBreak":
      return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
  }
}

function paragraphStyle(id: string, name: string, paragraphXml: string, runXml: string): string {
  return `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${paragraphXml}</w:pPr><w:rPr>${runXml}</w:rPr></w:style>`;
}

function stylesXml(): string {
  const headings = [32, 28, 26, 24, 22, 22]
    .map((size, index) =>
      paragraphStyle(
        `Heading${index + 1}`,
        `heading ${index + 1}`,
        `<w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${index}"/>`,
        `<w:b/><w:sz w:val="${size}"/>`,
      ),
    )
    .join("");
  const code = paragraphStyle(
    "Code",
    "Code",
    '<w:shd w:val="clear" w:color="auto" w:fill="F4F4F4"/><w:spacing w:after="160" w:line="240" w:lineRule="auto"/>',
    '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="19"/>',
  );
  const quote = paragraphStyle(
    "Quote",
    "Quote",
    '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="CCCCCC"/></w:pBdr><w:ind w:left="360"/>',
    '<w:color w:val="444444"/>',
  );
  const list = paragraphStyle("ListParagraph", "List Paragraph", '<w:spacing w:after="40"/>', "");
  return `${XML_HEADER}<w:styles ${NAMESPACES}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1155CC"/><w:u w:val="single"/></w:rPr></w:style>${headings}${code}${quote}${list}</w:styles>`;
}

function levels(format: "bullet" | "decimal"): string {
  return Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => {
    const text = format === "bullet" ? "•" : `%${level + 1}.`;
    return `<w:lvl w:ilvl="${level}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${INDENT * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>`;
  }).join("");
}

function numberingXml(builder: Builder): string {
  const ordered = builder.orderedLists
    .map(
      (list) =>
        `<w:num w:numId="${list.id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${list.level}"><w:startOverride w:val="${list.start}"/></w:lvlOverride></w:num>`,
    )
    .join("");
  return `${XML_HEADER}<w:numbering ${NAMESPACES}><w:abstractNum w:abstractNumId="0">${levels("bullet")}</w:abstractNum><w:abstractNum w:abstractNumId="1">${levels("decimal")}</w:abstractNum><w:num w:numId="${BULLET_NUMBERING}"><w:abstractNumId w:val="0"/></w:num>${ordered}</w:numbering>`;
}

const CONTENT_TYPES = `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>`;

const ROOT_RELATIONS = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${RELATION}/officeDocument" Target="word/document.xml"/></Relationships>`;

/**
 * @name buildDocx
 * @description A Word document from exported blocks, with pictures embedded and
 * math as editable equations.
 *
 * @example
 * const bytes = await buildDocx(blocks, rasterize);
 */
export async function buildDocx(
  blocks: readonly ExportBlock[],
  rasterize: Rasterize,
): Promise<Uint8Array> {
  const builder: Builder = {
    rasterize,
    media: [],
    relations: [],
    orderedLists: [],
    nextRelation: 1,
    nextPicture: 1,
  };
  relation(builder, "styles", "styles.xml", false);
  relation(builder, "numbering", "numbering.xml", false);
  let body = "";
  for (const block of blocks) body += await blockXml(builder, block, 0);
  const section =
    '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>';
  const encoder = new TextEncoder();
  function entry(name: string, xml: string): ZipEntry {
    return { name, data: encoder.encode(xml) };
  }
  return zipStore([
    entry("[Content_Types].xml", CONTENT_TYPES),
    entry("_rels/.rels", ROOT_RELATIONS),
    entry(
      "word/document.xml",
      `${XML_HEADER}<w:document ${NAMESPACES}><w:body>${body}${section}</w:body></w:document>`,
    ),
    entry("word/styles.xml", stylesXml()),
    entry("word/numbering.xml", numberingXml(builder)),
    entry(
      "word/_rels/document.xml.rels",
      `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${builder.relations.join("")}</Relationships>`,
    ),
    ...builder.media,
  ]);
}
