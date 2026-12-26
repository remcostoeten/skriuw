import type { Metadata } from "next";
import Link from "next/link";
import { cn } from "@skriuw/shared/helpers/cn";
import { card } from "@/components/frame/control";
import {
  CardGrid,
  PageCta,
  PageHero,
  PageSection,
  Steps,
  Note,
} from "@/components/page/page-shell";
import { JsonLd } from "@/components/page/json-ld";
import { socialImage } from "@/data/seo";
import { importGuides } from "@/modules/docs/import-guides";
import { docHref, importGuidePage } from "@/modules/docs/pages";

export const metadata: Metadata = {
  title: "Import from Obsidian, Notion, Bear and Apple Notes",
  description:
    "Skriuw scans local exports from Obsidian, Notion, Bear, Apple Notes and other apps. You see the detected format, destination, counts and warnings before anything changes in your workspace.",
  alternates: { canonical: "/import/" },
  openGraph: {
    siteName: "Skriuw",
    title: "Import notes from Obsidian, Notion, Bear and Apple Notes",
    description:
      "Preview the detected format, counts and warnings, then apply the import in one step. Works with exports from Obsidian, Notion, Bear, Apple Notes, Evernote, Joplin, Simplenote and plain files.",
    url: "https://skriuw.com/import/",
    images: [socialImage],
  },
};

const steps = [
  {
    title: "Choose the local export",
    body: "Pick a folder, individual files, a ZIP, a provider backup or a JSON export. Skriuw detects the format on your device and uploads nothing.",
  },
  {
    title: "Review the preview",
    body: "Check the counts, destination, detected format, re-import mode and any warnings.",
  },
  {
    title: "Apply the import",
    body: "Confirmed notes, folders, tags, properties, images and import receipts are saved in one atomic operation.",
  },
];

const sources = [
  {
    title: "Obsidian",
    body: "Import the vault folder. Keeps the folder tree, supported frontmatter, image embeds that match one file, and wikilinks that match one note. Alias and heading wikilinks stay as source text.",
  },
  {
    title: "Notion",
    body: "Import the ZIP you download from Notion's Markdown & CSV export. Page UUID suffixes are removed, database rows become notes and CSV columns become typed properties.",
  },
  {
    title: "Bear",
    body: "Reads .bear2bk backups and TextBundles with their Markdown, images, timestamps and exported tags. Encrypted and trashed notes are skipped and listed in the completion report.",
  },
  {
    title: "Apple Notes",
    body: "Export each note with File > Export as > Markdown in Apple Notes, put the files in one folder and import that folder. Skriuw doesn't read Apple's private Notes database.",
  },
  {
    title: "Evernote",
    body: "Imports notebooks, checkboxes, code blocks, tables, formatting and images from .enex files. Encrypted content and other attachments become placeholders listed in the report.",
  },
  {
    title: "OneNote",
    body: "Export pages as Single File Web Pages (.mht) from the OneNote desktop app. Text, headings, lists, tables, links and pictures import.",
  },
  {
    title: "Joplin",
    body: "Notebooks become nested folders and links to exported resources are resolved. Use Joplin's RAW export, not JEX.",
  },
  {
    title: "Simplenote",
    body: "Imports active notes, tags, timestamps and pins from notes.json. Trashed notes are skipped and counted.",
  },
  {
    title: "Plain files",
    body: "Import ordinary Markdown and text files, folders or ZIPs without choosing a provider. Skriuw also reads Google Keep Takeout folders and decrypted Standard Notes backups.",
  },
];

const fidelity = [
  {
    title: "Only unique targets resolve",
    body: "A wikilink or image name that matches more than one note or file stays as source text instead of pointing at a guess.",
  },
  {
    title: "Preserved in raw mode",
    body: "Markdown the structured editor can't represent safely stays intact in raw mode. The import report lists unsupported attachments and unreadable files.",
  },
  {
    title: "Remote images are blocked by default",
    body: "Remote images stay blocked unless you allow downloads. The first import that links https images asks once, and downloaded images are stored in the workspace. Local images transfer with cancellable progress.",
  },
  {
    title: "Import receipts",
    body: "Receipts let a later import skip previous matches, update imported content or create copies.",
  },
];

const importGuideUrl = docHref(importGuidePage);

export default function ImportPage() {
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "WebPage",
          name: "Import into Skriuw",
          url: "https://skriuw.com/import/",
          description:
            "How Skriuw previews, plans, and atomically applies imports from other notes applications.",
          isPartOf: { "@id": "https://skriuw.com/#website" },
          about: { "@type": "SoftwareApplication", name: "Skriuw" },
        }}
      />

      <PageHero
        marks={["Local source", "Previewed plan", "Atomic commit"]}
        title="Import notes from other apps."
        lede="Skriuw scans a local export and shows the notes, folders, properties, images and warnings it found. Nothing enters your workspace until you approve the import."
        actions={[
          { label: "Download the desktop app", href: "/download/" },
          { label: "Read the import guide", href: importGuideUrl },
        ]}
      />

      <PageSection
        lead="You see the plan"
        trail="before anything changes."
        intro="An import has three steps: select, review, apply. Cancelling during intake, preview or image transfer leaves the workspace unchanged."
      >
        <Steps steps={steps} />
      </PageSection>

      <PageSection
        lead="Import the export"
        trail="your current app produces."
        intro="Skriuw reads documented export formats and ordinary local files. It does not log in to another notes service or read a private application database."
      >
        <CardGrid columns={3} items={sources} />
      </PageSection>

      <PageSection
        lead="Moving from one app?"
        trail="Follow its guide."
        intro="Each guide covers the export, the import and what does not come across."
      >
        <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
          {importGuides.map((guide) => (
            <li key={guide.slug} className={cn(card, "relative flex flex-col gap-2 p-5")}>
              <h3 className="text-[15px] font-medium tracking-[-0.01em] text-ink-900">
                <Link
                  href={docHref(guide)}
                  className="outline-none after:absolute after:inset-0 after:rounded-[10px] focus-visible:after:outline-2 focus-visible:after:outline-accent/60"
                >
                  {guide.app}
                </Link>
              </h3>
              <p className="text-[14px] leading-[22px] text-ink-500">{guide.description}</p>
            </li>
          ))}
        </ul>
      </PageSection>

      <PageSection lead="Content Skriuw can't convert safely" trail="stays as source text.">
        <CardGrid columns={4} items={fidelity} />
        <Note className="mt-4">
          Skriuw rejects archives that contain absolute paths, parent traversal, symlinks, duplicate
          case-insensitive paths, excessive depth or entry counts, or more expanded data than the
          safety limits allow.
        </Note>
      </PageSection>

      <PageCta
        title="Preview an import before you apply it."
        body="Install Skriuw, open the command palette and choose an import command. Skriuw scans the source before it changes the workspace."
        actions={[
          { label: "Download Skriuw", href: "/download/" },
          { label: "Open the import guide", href: importGuideUrl },
        ]}
      />
    </>
  );
}
