# Move from OneNote to Skriuw

Skriuw reads the Single File Web Page export of OneNote, a file ending in `.mht`.

## Export from OneNote

Use the OneNote desktop app for Windows. Open a page, choose **File > Export**, select **Page**, and pick **Single File Web Page** (`.mht`).

Each file becomes one note, so export page by page to keep your pages apart. A section exported as one file arrives as one long note. Name each file after its page, because the file name becomes the note title. Put the files in one folder, with subfolders if you want folders in Skriuw.

The `.one` and `.onepkg` files that OneNote uses itself, and PDF or XPS exports, are not read.

## Import

1. Open the command palette and choose **Import notes from folder…** for the folder, or **Import provider export or files…** for individual files.
2. In the preview, check that the format is **OneNote**, then check the counts and warnings.
3. Choose **Import**.

## What comes across

- Text, headings, lists, tables and links.
- Bold, italic and struck through text.
- Pictures stored inside the export.
- The dates of the exported files. The date OneNote prints under a page title stays in the note as text.

## What does not

- Note tags, such as To Do boxes, are not turned into checklists or Skriuw tags.
- Colours, fonts and the position of text boxes on the page are dropped. Text arrives top to bottom.
- Drawings, handwriting, audio and attached files may be left out or become pictures.
- A picture that cannot be read becomes an `(attachment)` placeholder, and the report counts it.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
