import type { DocPage } from "@/modules/docs/pages";

type Guide = {
  slug: string;
  app: string;
  description: string;
  title?: string;
};

export type ImportGuide = DocPage & { app: string };

function importGuide({ slug, app, description, title }: Guide): ImportGuide {
  const heading = title ?? `Move from ${app} to Skriuw`;

  return {
    slug,
    app,
    title: heading,
    metaTitle: `${heading}: export and import guide`,
    description,
    source: `docs/import/${slug}.md`,
    href: `/import/${slug}/`,
  };
}

export const importGuides: ImportGuide[] = [
  importGuide({
    slug: "obsidian",
    app: "Obsidian",
    description:
      "Import your Obsidian vault into Skriuw: folders, frontmatter, wikilinks and images, and what stays as text.",
  }),
  importGuide({
    slug: "notion",
    app: "Notion",
    description:
      "Export Notion as Markdown and CSV and import the ZIP into Skriuw: pages, databases, images and what is left behind.",
  }),
  importGuide({
    slug: "bear",
    app: "Bear",
    description:
      "Import a Bear backup or TextBundles into Skriuw with images, dates and tags, and see which notes are skipped.",
  }),
  importGuide({
    slug: "simplenote",
    app: "Simplenote",
    description:
      "Import the Simplenote notes.json export into Skriuw with tags, dates and pinned notes.",
  }),
  importGuide({
    slug: "apple-notes",
    app: "Apple Notes",
    description:
      "Export Apple Notes as Markdown one note at a time and import the folder into Skriuw.",
  }),
  importGuide({
    slug: "skriuw-v1",
    app: "Skriuw v1",
    title: "Move from Skriuw v1 to this version",
    description:
      "Bring notes, folders, tags and journal days from the old Skriuw desktop vault into the current version.",
  }),
  importGuide({
    slug: "evernote",
    app: "Evernote",
    description:
      "Import Evernote .enex notebooks into Skriuw with tags, tables, checkboxes and images.",
  }),
  importGuide({
    slug: "onenote",
    app: "OneNote",
    description:
      "Export OneNote pages as Single File Web Pages and import them into Skriuw with text, lists, tables and pictures.",
  }),
  importGuide({
    slug: "joplin",
    app: "Joplin",
    description: "Import a Joplin RAW export into Skriuw with notebooks, tags and linked images.",
  }),
  importGuide({
    slug: "google-keep",
    app: "Google Keep",
    description:
      "Import the Keep folder from Google Takeout into Skriuw with checklists, labels and images.",
  }),
  importGuide({
    slug: "day-one",
    app: "Day One",
    description:
      "Import a Day One JSON export into the Skriuw journal with tags, photos and places.",
  }),
  importGuide({
    slug: "standard-notes",
    app: "Standard Notes",
    description: "Import a decrypted Standard Notes backup into Skriuw with tags and dates.",
  }),
  importGuide({
    slug: "logseq",
    app: "Logseq",
    description:
      "Import a Logseq graph into Skriuw: pages, journal days, tasks and properties, and what stays as text.",
  }),
];

export function findImportGuide(slug: string) {
  return importGuides.find((guide) => guide.slug === slug);
}
