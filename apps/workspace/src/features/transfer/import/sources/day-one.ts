import { dateKeyOf, type DateKey } from "@skriuw/renderer-core/journal/dates";
import { sanitizeFileName } from "@/features/transfer/export/entries";
import {
  noteTitleFromContent,
  relativeLinkBetween,
  type ImportBundle,
  type ImportSourceAdapter,
  type ImportWarning,
  type ImportedNote,
  type ImportedNoteProperty,
} from "@/features/transfer/import/parsing/bundle";
import type { MarkdownTree, MarkdownTreeFile } from "@/features/transfer/import/parsing/tree";

type DayOnePhoto = {
  identifier?: string;
  md5?: string;
  type?: string;
};

type DayOneLocation = {
  placeName?: string;
  localityName?: string;
  country?: string;
};

type DayOneEntry = {
  uuid: string;
  creationDate: string;
  modifiedDate?: string;
  timeZone?: string;
  text?: string;
  tags?: string[];
  starred?: boolean;
  location?: DayOneLocation;
  photos?: DayOnePhoto[];
  videos?: unknown[];
  audios?: unknown[];
  pdfAttachments?: unknown[];
};

type Journal = {
  file: MarkdownTreeFile;
  entries: DayOneEntry[];
};

// An inline reference to a photo, video, audio or PDF moment.
const MOMENT = /!\[[^\]]*\]\(dayone-moment:\/(?:\/|[a-zA-Z]+\/)([A-Za-z0-9]+)\)/g;

function parseJournal(file: MarkdownTreeFile): Journal | null {
  if (!/\.json$/i.test(file.relativePath)) return null;
  try {
    const parsed = JSON.parse(file.content) as {
      metadata?: { version?: unknown };
      entries?: unknown;
    };
    if (!parsed?.metadata?.version || !Array.isArray(parsed.entries)) return null;
    const entries = (parsed.entries as DayOneEntry[]).filter(
      (entry) => typeof entry?.uuid === "string" && typeof entry.creationDate === "string",
    );
    return entries.length > 0 ? { file, entries } : null;
  } catch {
    return null;
  }
}

function journals(tree: MarkdownTree): Journal[] {
  return tree.files.map(parseJournal).filter((journal) => journal !== null);
}

/** The day the entry was written on, in the time zone it was written in. */
function entryDay(entry: DayOneEntry): DateKey | null {
  const at = new Date(entry.creationDate);
  if (Number.isNaN(at.getTime())) return null;
  if (!entry.timeZone) return dateKeyOf(at);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: entry.timeZone }).format(at);
  } catch {
    return dateKeyOf(at);
  }
}

function millis(value: string | undefined): number | undefined {
  const at = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? at : undefined;
}

function place(location: DayOneLocation | undefined): string {
  return [location?.placeName, location?.localityName, location?.country]
    .filter((part) => typeof part === "string" && part.trim().length > 0)
    .join(", ");
}

function entryProperties(entry: DayOneEntry): ImportedNoteProperty[] {
  const properties: ImportedNoteProperty[] = [];
  const location = place(entry.location);
  if (location) {
    properties.push({ name: "Location", value: { type: "text", value: location } });
  }
  if (entry.starred) {
    properties.push({ name: "Starred", value: { type: "checkbox", value: true } });
  }
  return properties;
}

function parse(tree: MarkdownTree): ImportBundle {
  const notes: ImportedNote[] = [];
  const warnings: ImportWarning[] = [];
  const directories = new Set<string>();
  const assets = new Map((tree.assets ?? []).map((path) => [path.toLowerCase(), path]));
  let missingPhotos = 0;
  let otherMedia = 0;
  let undated = 0;

  for (const { file, entries } of journals(tree)) {
    const cut = file.relativePath.lastIndexOf("/");
    const root = cut === -1 ? "" : file.relativePath.slice(0, cut + 1);
    const journalName = sanitizeFileName(file.relativePath.slice(cut + 1).replace(/\.json$/i, ""));
    directories.add(journalName);
    for (const entry of entries) {
      const dateKey = entryDay(entry);
      if (dateKey === null) {
        undated += 1;
        continue;
      }
      // The identifier keeps the path stable, so importing again updates nothing twice.
      const relativePath = `${journalName}/${dateKey} ${entry.uuid.slice(0, 8)}.md`;
      const photos = new Map((entry.photos ?? []).map((photo) => [photo.identifier ?? "", photo]));
      const placed = new Set<DayOnePhoto>();
      function link(photo: DayOnePhoto): string {
        const extension = photo.type === "jpg" ? "jpeg" : (photo.type ?? "jpeg");
        const found = assets.get(`${root}photos/${photo.md5}.${extension}`.toLowerCase());
        if (!found) {
          missingPhotos += 1;
          return "";
        }
        return `![](${relativeLinkBetween(relativePath, found)})`;
      }
      let body = (entry.text ?? "").replace(/\r\n/g, "\n").replace(MOMENT, (_, identifier) => {
        const photo = photos.get(identifier);
        if (!photo) {
          otherMedia += 1;
          return "";
        }
        placed.add(photo);
        return link(photo);
      });
      const unplaced = [...photos.values()].filter((photo) => !placed.has(photo)).map(link);
      body = [body.trim(), ...unplaced].filter(Boolean).join("\n\n");
      const tags = (entry.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
      const properties = entryProperties(entry);
      notes.push({
        relativePath,
        title: noteTitleFromContent(body, dateKey),
        markdown: body,
        ...(tags.length > 0 ? { tags } : {}),
        ...(properties.length > 0 ? { properties } : {}),
        createdAt: millis(entry.creationDate),
        modifiedAt: millis(entry.modifiedDate) ?? millis(entry.creationDate),
        journalDay: { dateKey, mood: null },
      });
    }
  }

  function warn(count: number, message: string): void {
    if (count > 0) warnings.push({ message: `${message} (${count})` });
  }
  warn(missingPhotos, "Photos not found next to the export were skipped");
  warn(otherMedia, "Videos, recordings and PDFs cannot be imported and were left out");
  warn(undated, "Entries without a readable date were skipped");

  return {
    sourceId: dayOneSource.id,
    sourceLabel: dayOneSource.label,
    directories: [...directories],
    notes,
    warnings,
  };
}

export const dayOneSource: ImportSourceAdapter = {
  id: "day-one",
  label: "Day One",
  detect(tree) {
    return journals(tree).length > 0 ? 0.95 : 0;
  },
  parse,
};
