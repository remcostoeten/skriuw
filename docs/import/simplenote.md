# Move from Simplenote to Skriuw

Skriuw reads the `notes.json` file from a Simplenote export.

## Export from Simplenote

Export your notes from Simplenote and keep the file named `notes.json`. If the export arrives as a ZIP, you can import the ZIP directly.

## Import

1. Open the command palette and choose **Import provider export or files…**.
2. Choose `notes.json` or the ZIP that holds it.
3. In the preview, check that the format is **Simplenote**, then check the counts and warnings.
4. Choose **Import**.

## What comes across

- Active notes, titled after their first line.
- Tags, created and modified dates.
- Pinned notes stay pinned.

## What does not

- Trashed notes are skipped and counted.
- Simplenote has no folders, so notes land together in the destination you pick. The preview can place them in a folder per year instead.
- Version history and published links are not part of `notes.json`.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
