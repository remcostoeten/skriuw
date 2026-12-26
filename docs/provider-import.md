# Import notes from another app

Skriuw imports local exports. Note content stays on the device.

Open the command palette and choose:

- **Import notes from folder…** for Markdown, text, Obsidian vaults, extracted
  Notion exports, TextBundles, Joplin RAW exports, Logseq graphs, or Google Keep
  Takeout folders.
- **Import provider export or files…** for ZIP, `.bear2bk`, `.enex`, Markdown, text,
  Simplenote JSON, Standard Notes backups, Notion CSV, or OneNote `.mht` files.

Skriuw scans the source before changing the workspace. Check the detected format,
destination, re-import mode, counts, and warnings in the preview. Change the
format when a generic Markdown folder came from Apple Notes. Cancel during
intake, preview, or image transfer leaves workspace records unchanged.

Under **Organize** the preview can place everything in a folder named after the
detected app and split imported notes into folders by the year they were created.
Both reuse a folder of that name when one already exists, so importing the same
export twice does not stack up folders. Notes the export gives no dates take the
created and modified dates of their files.

Markdown and Obsidian notes take their title from a frontmatter `title:`, then a
leading `# heading`, which is removed from the body so it does not repeat the
title, then the file name. MDX files convert to Markdown without loss: ESM
statements and component tags become `mdx` code blocks, and inline tags and
`{expressions}` become inline code.

Confirmed note, folder, tag, property, image-record, and document changes commit
together with durable import receipts. Re-import can skip previous matches,
update their content and imported properties, or create copies. Receipts whose
note was deleted are ignored, so a trashed note re-imports instead of silently
being skipped.

## Step by step guides

- [Obsidian](import/obsidian.md)
- [Notion](import/notion.md)
- [Bear](import/bear.md)
- [Simplenote](import/simplenote.md)
- [Apple Notes](import/apple-notes.md)
- [Skriuw v1](import/skriuw-v1.md)
- [Evernote](import/evernote.md)
- [OneNote](import/onenote.md)
- [Joplin](import/joplin.md)
- [Google Keep](import/google-keep.md)
- [Day One](import/day-one.md)
- [Standard Notes](import/standard-notes.md)
- [Logseq](import/logseq.md)

## Provider export routes

### Obsidian

Choose the vault folder. Skriuw ignores `.obsidian`, preserves the folder tree,
maps supported frontmatter, resolves unambiguous image embeds, and imports
wikilinks when their target title is unique. Alias (`[[target|label]]`) and
heading (`[[target#heading]]`) wikilinks stay as source text. Complex
frontmatter remains exact raw Markdown.

### Logseq

Choose the graph folder, the one that holds `pages` and `journals`. Journal files
become journal days, and `TODO` and `DONE` blocks become checklist items with
their scheduled or deadline date. Page properties and tags carry over. Block
references and queries stay as text.

### Notion

In Notion, export as **Markdown & CSV** and include files. Import the downloaded
ZIP directly. Page UUID suffixes are removed. Database rows become notes under a
database folder; CSV columns become typed properties.

### Bear

Import a `.bear2bk` backup directly, or choose a folder containing TextBundles.
Skriuw reads TextBundle Markdown, images, timestamps, and exported tags. Trashed
and encrypted notes remain skipped and appear in the report.

### Simplenote

Import `notes.json` or its containing folder. Active notes, tags, timestamps, and
pinned notes import. Trashed notes remain skipped and counted.

### Skriuw v1

Choose the old desktop vault folder or a ZIP of it. Notes keep their folders,
tags, and timestamps, and their v1 frontmatter is removed. Person mentions and
inline marks become plain text. Journal days, the files with a `dateKey` in
their frontmatter, go into the journal on their date with their mood. A day the
journal already has stays a regular note, and the report counts it. The desktop
app kept its journal in the hidden `.skriuw/journal` folder, which import skips,
so copy those files into a visible folder first.

### Evernote

In Evernote, export a notebook as `.enex` and import the file directly, or place
several `.enex` files in one folder to get a folder per notebook. Checkboxes,
code blocks, tables, formatting, and images import. Encrypted content and other
attachments become placeholders listed in the report.

### OneNote

In the OneNote desktop app for Windows, export a page as a **Single File Web
Page** (`.mht`). Import that file, or a folder of them. Text, headings, lists,
tables, links and pictures import. OneNote's own `.one` and `.onepkg` files and
PDF exports are not read.

### Joplin

Export as **RAW** (a folder), not JEX, and choose that folder. Notebooks become
nested folders, and resource links resolve to the exported `resources` files.

### Day One

In Day One, export a journal as JSON, then import the extracted folder or the
ZIP. Each entry becomes a journal entry on the day it was written, with its
tags, photos and place. Videos, recordings, PDFs and weather are not imported.

### Google Keep

In Google Takeout, export Keep and import the extracted `Keep` folder. Checklists
become checkboxes, labels become tags, and pin, archive, and color become
properties. Trashed notes remain skipped and counted.

### Standard Notes

Import a **decrypted** backup file. Tags attach through the backup's references.
An encrypted backup is reported as an error instead of importing as unreadable
text.

### Apple Notes

In Apple Notes, select a note and choose **File > Export as > Markdown**. Apple
documents this as a selected-note operation and does not document bulk Markdown
export. Repeat it for each note, collect the files in one folder, then choose
that folder and select **Apple Notes Markdown** in Skriuw. Skriuw does not read
Apple's private Notes database. See [Apple's Notes export guide](https://support.apple.com/guide/notes/import-export-and-print-notes-not201900c07/mac/26).

## Safety and fidelity

- Remote images stay blocked unless you allow downloads. The first import that
  links `https` images asks once and saves the answer under Settings, Data.
  Downloaded images are stored in the workspace; notes never load them from
  the web ([ADR-0051](adr/0051-remote-images-at-import.md)).
- Ambiguous links and image basenames stay as source text.
- Unsupported Markdown uses lossless raw mode.
- Tags on raw-preserved notes become a typed `Tags` property and workspace
  backlinks without modifying source Markdown.
- Unsupported attachments and unreadable files appear in preview and completion
  reports.
- Archives reject absolute paths, parent traversal, symlinks, duplicate
  case-insensitive paths, excessive depth, excessive entry counts, and expanded
  data beyond safety limits.
