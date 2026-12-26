# Move from Skriuw v1 to this version

Skriuw reads the vault folder of the old desktop app.

## Prepare the vault

The old desktop app kept notes as Markdown files in a vault folder. Its journal sat in the hidden `.skriuw/journal` folder, and import skips hidden folders. To bring your journal across, copy the files from `.skriuw/journal` into a normal folder inside the vault first.

## Import

1. Open the command palette and choose **Import notes from folder…**. To import a ZIP of the vault, choose **Import provider export or files…** instead.
2. Choose the vault folder.
3. In the preview, check that the format is **Skriuw v1**, then check the counts and warnings.
4. Choose **Import**.

## What comes across

- Notes, folders and tags.
- Created and modified dates.
- Journal entries, the files with a `dateKey` in their frontmatter, on their own date with their mood.

## What does not

- A day your journal already has stays a regular note, and the report counts it.
- Person mentions and inline marks become plain text.
- The old frontmatter is removed from the note body.
- Settings from the old app are not imported.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
