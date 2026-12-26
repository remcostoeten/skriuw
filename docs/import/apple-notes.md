# Move from Apple Notes to Skriuw

Apple Notes has no bulk Markdown export, so this route is one note at a time. Skriuw does not read Apple's private Notes database.

## Export from Apple Notes

1. In Apple Notes, select a note and choose **File > Export as > Markdown**.
2. Repeat for every note you want to move.
3. Put the exported files in one folder. Make subfolders first if you want them to become folders in Skriuw.

Apple documents this in its [guide to importing, exporting and printing notes](https://support.apple.com/guide/notes/import-export-and-print-notes-not201900c07/mac/26).

## Import

1. Open the command palette and choose **Import notes from folder…**.
2. Choose the folder of exported files.
3. In the preview, set the format to **Apple Notes Markdown**. It is not detected on its own, because these are ordinary Markdown files.
4. Check the counts and warnings, then choose **Import**.

## What comes across

- Each Markdown file as a note, titled after its file name.
- Your subfolders.
- Images the files link to, when those image files sit in the folder.
- Created and modified dates from the exported files, which can be the export time rather than the date you wrote the note.

## What does not

- Folders from Apple Notes are not part of the export. Recreate them as subfolders before importing.
- Locked notes cannot be exported while locked.
- Drawings and other attachments that the export leaves out do not arrive.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
