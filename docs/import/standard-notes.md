# Move from Standard Notes to Skriuw

Skriuw reads a decrypted Standard Notes backup.

## Export from Standard Notes

Download a **decrypted** backup. An encrypted backup cannot be read, and Skriuw reports it as an error instead of importing unreadable text.

## Import

1. Open the command palette and choose **Import provider export or files…**.
2. Choose the backup file, or the ZIP that holds it.
3. In the preview, check that the format is **Standard Notes**, then check the counts and warnings.
4. Choose **Import**.

## What comes across

- Notes with their titles, text, created and updated dates.
- Tags.

## What does not

- Trashed notes are skipped and counted.
- Files and attachments are not imported.
- Folders from tag nesting are not recreated.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
