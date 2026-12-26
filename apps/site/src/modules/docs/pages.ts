import { repoUrl } from "@/data/content";

export type DocPage = {
  slug: string;
  title: string;
  metaTitle: string;
  description: string;
  source: string;
  /** Canonical path when the page is not served under /docs/. */
  href?: string;
  outlineLabels?: boolean;
  detail?: DocPage;
};

export const docBranch = "daddy";

export const featureDetailPage: DocPage = {
  slug: "features/all",
  title: "Every feature in detail",
  metaTitle: "Every Skriuw feature in detail: editor, journal, tasks, sync and AI",
  description:
    "Each Skriuw feature with how it works, its shortcuts, what it stores and the decision records behind it.",
  source: "docs/FEATURES.md",
  outlineLabels: true,
};

export const featuresPage: DocPage = {
  slug: "features",
  title: "Features",
  metaTitle: "Features: local-first notes, journal, tasks, search and sync",
  description:
    "The Skriuw feature list: the editor, journal, tasks, search, history, import and export, sync, AI and the mobile app.",
  source: "docs/FEATURES.md",
  outlineLabels: true,
  detail: featureDetailPage,
};

export const importGuidePage: DocPage = {
  slug: "provider-import",
  title: "Import notes from another app",
  metaTitle: "Import notes from Obsidian, Notion, Evernote, Bear and more",
  description:
    "How to export your notes from Obsidian, Notion, Bear, Evernote, Joplin, Google Keep, Apple Notes and others, and import them into Skriuw.",
  source: "docs/provider-import.md",
};

export const docPages: DocPage[] = [
  featuresPage,
  importGuidePage,
  {
    slug: "shortcuts",
    title: "Keyboard shortcuts",
    metaTitle: "Skriuw keyboard shortcuts: a printable sheet",
    description: "Every default Skriuw shortcut on Windows, Linux and macOS, ready to print.",
    source: "docs/shortcuts.md",
  },
  {
    slug: "cli",
    title: "Command line",
    metaTitle: "skriuw-cli: inspect, search, back up and export a Skriuw workspace",
    description: "Every skriuw-cli command and the JSON fields scripts can rely on.",
    source: "docs/cli.md",
  },
  {
    slug: "data-storage",
    title: "How your data is stored",
    metaTitle: "Where Skriuw keeps your notes: database, archives and verified backups",
    description:
      "Where your Skriuw workspace lives, what an archive contains and how backups are checked, in plain language.",
    source: "docs/data-storage.md",
  },
  {
    slug: "architecture",
    title: "Architecture",
    metaTitle: "Architecture: Rust core, SQLite storage and the operation pipeline",
    description:
      "The Rust domain layer, SQLite as canonical storage, the operation pipeline, and the rules that keep disk access out of navigation.",
    source: "docs/ARCHITECTURE.md",
  },
  {
    slug: "performance-contract",
    title: "Performance contract",
    metaTitle: "Performance contract: the interaction budgets Skriuw is held to",
    description:
      "The interaction budgets Skriuw is held to, how each one is measured, and what happens to a change that breaks them.",
    source: "docs/performance-contract.md",
  },
];

export function findDocPage(slug: string) {
  return docPages.find((page) => page.slug === slug);
}

export function docHref(page: DocPage) {
  return page.href ?? `/docs/${page.slug}/`;
}

export function docSourceUrl(page: DocPage) {
  return `${repoUrl}/blob/${docBranch}/${page.source}`;
}
