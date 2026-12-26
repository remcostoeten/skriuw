# Move from Google Keep to Skriuw

Skriuw reads the Keep folder from a Google Takeout download.

## Export from Google

In Google Takeout, select Keep, download the archive and extract it. The notes are in the `Keep` folder.

## Import

1. Open the command palette and choose **Import notes from folder…**.
2. Choose the extracted `Keep` folder.
3. In the preview, check that the format is **Google Keep**, then check the counts and warnings.
4. Choose **Import**.

## What comes across

- Note text, and checklists as checkboxes.
- Labels as tags.
- Images that sit next to the note in the export.
- Web links that Keep attached to a note, listed at the end.
- Pinned, archived and colour as note properties.
- Created and edited dates.

## What does not

- Trashed notes are skipped and counted.
- Attachments that are missing from the export, or are not images, are skipped and counted.
- Reminders and collaborators are not imported.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
