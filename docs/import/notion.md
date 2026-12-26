# Move from Notion to Skriuw

Skriuw reads the ZIP file Notion produces when you export as Markdown and CSV.

## Export from Notion

In Notion, export the workspace or a page as **Markdown & CSV**, and include files. Keep the downloaded ZIP as it is.

## Import

1. Open the command palette and choose **Import provider export or files…**.
2. Choose the ZIP. If Notion put further ZIP files inside it, unpack the outer one first and import each inner ZIP, because a ZIP inside a ZIP is not read.
3. In the preview, check that the format is **Notion**, then check the destination, the counts and the warnings.
4. Choose **Import**.

## What comes across

- Pages and their folders, with the long ID that Notion adds to names removed.
- Links between imported pages, turned into wikilinks.
- Images that the export contains.
- Databases: each CSV becomes a folder, each row becomes a note, and each column becomes a typed property (text, number, date, link or checkbox).

## What does not

- Views, filters, formulas, relations and rollups are not recreated. A column arrives with the text the CSV holds.
- A database row that Notion exported both as a page and as a CSV row arrives twice: once with its page content and once with its properties.
- Links to a database CSV stay as links to the source file and are counted in the report.
- Comments and page history are not part of the export.
- Attachments other than images are skipped and listed.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
