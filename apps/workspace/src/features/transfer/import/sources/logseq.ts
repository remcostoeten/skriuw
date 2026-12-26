import { t } from "@/shared/i18n/translate";
import { isDateKey } from "@skriuw/renderer-core/journal/dates";
import { sanitizeFileName } from "@/features/transfer/export/entries";
import {
  noteTitleFromPath,
  type ImportBundle,
  type ImportSourceAdapter,
  type ImportWarning,
  type ImportedNote,
  type ImportedNoteProperty,
} from "@/features/transfer/import/parsing/bundle";
import type { MarkdownTree, MarkdownTreeFile } from "@/features/transfer/import/parsing/tree";

// `journals/2026_01_05.md`, optionally inside the graph folder.
const JOURNAL_PATH = /(?:^|\/)journals\/(\d{4})_(\d{2})_(\d{2})\.md$/i;
const PAGE_PATH = /(?:^|\/)pages\/[^/]+\.md$/i;
// A `key:: value` line, either on its own or as the first bullet of a page.
const PROPERTY_LINE = /^\s*(?:-\s+)?([A-Za-z][\w-]*)::\s*(.*)$/;
const BLOCK_METADATA = /^\s*(?:id|collapsed)::\s/i;
const TASK_LINE = /^(\s*)-\s+(TODO|DOING|NOW|LATER|WAITING|DONE|CANCELED|CANCELLED)\s+(.*)$/;
const SCHEDULE_LINE = /^\s*(?:SCHEDULED|DEADLINE):\s*<(\d{4}-\d{2}-\d{2})[^>]*>\s*$/;
const BLOCK_REFERENCE = /\(\([0-9a-f]{8}-[0-9a-f-]{27}\)\)/gi;
const PAGE_EMBED = /\{\{embed\s+(\[\[[^\]]+\]\])\s*\}\}/gi;
const QUERY = /\{\{query\b/i;

type LogseqPage = {
  title: string | null;
  tags: string[];
  properties: ImportedNoteProperty[];
  markdown: string;
  blockReferences: number;
  queries: number;
};

function pageName(relativePath: string): string {
  const name = noteTitleFromPath(relativePath).replaceAll("___", "/");
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

function listValues(value: string): string[] {
  return value
    .split(",")
    .map((item) =>
      item
        .trim()
        .replace(/^#?\[\[(.*)\]\]$/, "$1")
        .replace(/^#/, ""),
    )
    .filter((item) => item.length > 0);
}

/** Page properties are the `key::` lines a page opens with. */
function splitProperties(lines: readonly string[]) {
  const tags: string[] = [];
  const properties: ImportedNoteProperty[] = [];
  let title: string | null = null;
  let index = 0;
  for (; index < lines.length; index += 1) {
    const match = PROPERTY_LINE.exec(lines[index] ?? "");
    if (!match) {
      break;
    }
    const name = (match[1] ?? "").toLowerCase();
    const value = (match[2] ?? "").trim();
    if (name === "id" || name === "collapsed" || value.length === 0) {
      continue;
    }
    if (name === "title") {
      title = value;
    } else if (name === "tags") {
      tags.push(...listValues(value));
    } else {
      properties.push({ name: match[1] ?? name, value: { type: "text", value } });
    }
  }
  return { title, tags, properties, body: lines.slice(index) };
}

function readPage(content: string): LogseqPage {
  const { title, tags, properties, body } = splitProperties(
    content.replace(/\r\n/g, "\n").split("\n"),
  );
  const lines: string[] = [];
  let lastTask: number | null = null;
  let blockReferences = 0;
  let queries = 0;
  let fenced = false;
  for (const raw of body) {
    const line = raw.replace(/^\t+/, (tabs) => "  ".repeat(tabs.length));
    if (/^\s*(?:-\s+)?```/.test(line)) {
      fenced = !fenced;
    }
    if (fenced) {
      lines.push(line);
      continue;
    }
    if (BLOCK_METADATA.test(line)) {
      continue;
    }
    const schedule = SCHEDULE_LINE.exec(line);
    if (schedule && lastTask !== null) {
      lines[lastTask] = `${(lines[lastTask] ?? "").replace(/ 📅 \S+$/, "")} 📅 ${schedule[1]}`;
      continue;
    }
    blockReferences += line.match(BLOCK_REFERENCE)?.length ?? 0;
    queries += QUERY.test(line) ? 1 : 0;
    const linked = line.replace(PAGE_EMBED, "$1");
    const task = TASK_LINE.exec(linked);
    if (task) {
      const done = /^(DONE|CANCELL?ED)$/.test(task[2] ?? "");
      lastTask = lines.length;
      lines.push(`${task[1]}- [${done ? "x" : " "}] ${task[3]}`);
      continue;
    }
    if (/^\s*-/.test(linked)) {
      lastTask = null;
    }
    lines.push(linked);
  }
  const markdown = lines
    .filter((line) => !/^\s*-\s*$/.test(line))
    .join("\n")
    .trim();
  return { title, tags, properties, markdown, blockReferences, queries };
}

function journalDay(relativePath: string): string | null {
  const match = JOURNAL_PATH.exec(relativePath);
  const key = match ? `${match[1]}-${match[2]}-${match[3]}` : null;
  return key !== null && isDateKey(key) ? key : null;
}

function logseqFiles(tree: MarkdownTree): MarkdownTreeFile[] {
  return tree.files.filter(
    (file) => PAGE_PATH.test(file.relativePath) || JOURNAL_PATH.test(file.relativePath),
  );
}

function parse(tree: MarkdownTree): ImportBundle {
  const notes: ImportedNote[] = [];
  const warnings: ImportWarning[] = [];
  const directories = new Set<string>();
  let blockReferences = 0;
  let queries = 0;
  for (const file of logseqFiles(tree)) {
    const page = readPage(file.content);
    if (page.markdown.length === 0 && page.properties.length === 0 && page.tags.length === 0) {
      continue;
    }
    blockReferences += page.blockReferences;
    queries += page.queries;
    const dateKey = journalDay(file.relativePath);
    if (dateKey === null) {
      const cut = file.relativePath.lastIndexOf("/");
      directories.add(sanitizeFileName(file.relativePath.slice(0, cut)));
    }
    notes.push({
      relativePath: file.relativePath,
      title: page.title ?? dateKey ?? pageName(file.relativePath),
      markdown: page.markdown,
      ...(page.tags.length > 0 ? { tags: page.tags } : {}),
      ...(page.properties.length > 0 ? { properties: page.properties } : {}),
      ...(dateKey !== null ? { journalDay: { dateKey, mood: null } } : {}),
    });
  }

  function warn(count: number, message: string): void {
    if (count > 0) warnings.push({ message: `${message} (${count})` });
  }
  warn(blockReferences, t("transfer.logseqBlockReferences"));
  warn(queries, t("transfer.logseqQueries"));

  return {
    sourceId: logseqSource.id,
    sourceLabel: logseqSource.label,
    directories: [...directories],
    notes,
    warnings,
  };
}

export const logseqSource: ImportSourceAdapter = {
  id: "logseq",
  label: "Logseq",
  detect(tree) {
    return tree.files.some((file) => journalDay(file.relativePath) !== null) ? 0.9 : 0;
  },
  parse,
};
