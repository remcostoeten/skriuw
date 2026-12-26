import type { MarkdownTree, MarkdownTreeFile } from "@/features/transfer/import/parsing/tree";
import { imageFileExtension, sanitizeFileName } from "@/features/transfer/export/entries";
import {
  relativeLinkBetween,
  type ImportBundle,
  type ImportSourceAdapter,
  type ImportedNote,
  type ImportWarning,
} from "@/features/transfer/import/parsing/bundle";
import { md5Hex } from "@/features/transfer/import/parsing/md5";
import { parseMht, type MhtPart } from "@/features/transfer/import/parsing/mht";
import { decodeXmlEntities, enmlToMarkdown } from "./enml-to-markdown";

const MHT_FILE = /\.mht(?:ml)?$/i;
// `<meta name=Generator content="Microsoft OneNote 15">` and `<meta name=ProgId content=OneNote.File>`.
const ONENOTE_META = /<meta[^>]*\b(?:Generator|ProgId)\b[^>]*OneNote/i;
const IMAGE_TAG = /<img\b[^>]*>/gi;
const MAX_ALT_LENGTH = 120;

type OneNotePage = {
  html: string;
  parts: MhtPart[];
};

type ImageReference = {
  source: string;
  alt: string;
};

function readPage(file: MarkdownTreeFile): OneNotePage | null {
  if (!MHT_FILE.test(file.relativePath)) {
    return null;
  }
  const parts = parseMht(file.content);
  const html = parts?.find((part) => part.contentType === "text/html")?.text();
  return parts && html && ONENOTE_META.test(html) ? { html, parts } : null;
}

function attribute(tag: string, name: string): string {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(
    tag,
  );
  return decodeXmlEntities(match?.[1] ?? match?.[2] ?? match?.[3] ?? "");
}

/** OneNote writes bold, italic and struck text as styled spans, which become tags here. */
function markStyledSpans(html: string): string {
  const closers: string[] = [];
  return html.replace(/<\/?span\b[^>]*>/gi, (tag) => {
    if (tag.startsWith("</")) {
      return closers.pop() ?? "";
    }
    if (tag.endsWith("/>")) {
      return "";
    }
    const style = attribute(tag, "style");
    const names = [
      /font-weight\s*:\s*bold/i.test(style) ? "b" : "",
      /font-style\s*:\s*italic/i.test(style) ? "i" : "",
      /text-decoration\s*:[^;]*line-through/i.test(style) ? "s" : "",
    ].filter(Boolean);
    closers.push(
      names
        .map((name) => `</${name}>`)
        .reverse()
        .join(""),
    );
    return names.map((name) => `<${name}>`).join("");
  });
}

function prepareHtml(html: string) {
  const images: ImageReference[] = [];
  const content = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  const body = markStyledSpans(
    content
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, "")
      .replace(/(<li\b[^>]*>)\s*<p\b[^>]*>/gi, "$1"),
  ).replace(IMAGE_TAG, (tag) => {
    images.push({
      source: attribute(tag, "src"),
      alt: attribute(tag, "alt")
        .replace(/[[\]]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_ALT_LENGTH),
    });
    return `<en-media hash="img-${images.length - 1}"/>`;
  });
  return { body, images };
}

function decodedPath(value: string): string {
  try {
    return decodeURIComponent(value).replaceAll("\\", "/");
  } catch {
    return value.replaceAll("\\", "/");
  }
}

function findImagePart(parts: readonly MhtPart[], source: string): MhtPart | undefined {
  if (/^cid:/i.test(source)) {
    const id = source.slice(4);
    return parts.find((part) => part.contentId === id);
  }
  const wanted = decodedPath(source);
  return parts.find((part) => {
    if (part.location === null) {
      return false;
    }
    const location = decodedPath(part.location);
    return location === wanted || location.endsWith(`/${wanted}`);
  });
}

function fileStem(relativePath: string): string {
  return relativePath.slice(relativePath.lastIndexOf("/") + 1).replace(MHT_FILE, "");
}

/** OneNote repeats the page title as its first line, which would show it twice. */
function withoutTitleLine(markdown: string, title: string): string {
  const [first = "", ...rest] = markdown.split("\n");
  const plain = first.replace(/^#+\s*/, "").replace(/[*_~]/g, "");
  return plain.trim().toLowerCase() === title.trim().toLowerCase()
    ? rest.join("\n").replace(/^\n+/, "")
    : markdown;
}

function count(total: number, noun: string): string {
  return `${total} ${noun}${total === 1 ? "" : "s"}`;
}

function parse(tree: MarkdownTree): ImportBundle {
  const notes: ImportedNote[] = [];
  const warnings: ImportWarning[] = [];
  const embeddedFiles = new Map<string, Uint8Array>();
  const taken = new Set<string>();
  let missingImages = 0;
  for (const file of tree.files) {
    if (!MHT_FILE.test(file.relativePath)) {
      continue;
    }
    const page = readPage(file);
    if (!page) {
      warnings.push({
        path: file.relativePath,
        message: "Skipped a web page file that OneNote did not write",
      });
      continue;
    }
    const title = fileStem(file.relativePath);
    const prefix = file.relativePath.slice(0, file.relativePath.lastIndexOf("/") + 1);
    const baseName = sanitizeFileName(title);
    let relativePath = `${prefix}${baseName}.md`;
    let counter = 2;
    while (taken.has(relativePath.toLowerCase())) {
      relativePath = `${prefix}${baseName} (${counter}).md`;
      counter += 1;
    }
    taken.add(relativePath.toLowerCase());
    const { body, images } = prepareHtml(page.html);
    const conversion = enmlToMarkdown(body, (hash) => {
      const image = images[Number(hash.slice(4))];
      if (!image || image.source.length === 0) {
        return null;
      }
      const part = findImagePart(page.parts, image.source);
      if (!part) {
        return /^https?:/i.test(image.source) ? `![${image.alt}](${image.source})` : null;
      }
      const extension = imageFileExtension(part.contentType);
      const bytes = part.bytes();
      if (extension === "img" || !bytes || bytes.length === 0) {
        return null;
      }
      const path = `_attachments/${md5Hex(bytes)}.${extension}`;
      embeddedFiles.set(path, bytes);
      return `![${image.alt}](${relativeLinkBetween(relativePath, path)})`;
    });
    missingImages += conversion.mediaCount;
    notes.push({
      relativePath,
      title,
      markdown: withoutTitleLine(conversion.markdown, title),
      createdAt: file.createdAt ?? undefined,
      modifiedAt: file.modifiedAt ?? undefined,
    });
  }
  if (missingImages > 0) {
    warnings.push({
      message: `${count(missingImages, "picture")} could not be read and became "(attachment)" placeholders`,
    });
  }
  const notePaths = notes.map((note) => note.relativePath);
  const directories = tree.directories.filter((directory) =>
    notePaths.some((path) => path.startsWith(`${directory}/`)),
  );
  return {
    sourceId: oneNoteSource.id,
    sourceLabel: oneNoteSource.label,
    directories,
    notes,
    warnings,
    embeddedFiles,
  };
}

export const oneNoteSource: ImportSourceAdapter = {
  id: "onenote",
  label: "OneNote",
  detect(tree) {
    return tree.files.some((file) => readPage(file) !== null) ? 0.95 : 0;
  },
  parse,
};
