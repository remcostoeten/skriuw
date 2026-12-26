# Move from Bear to Skriuw

Skriuw reads a Bear backup file, or a folder of TextBundles.

## Export from Bear

Create a backup in Bear, which saves a `.bear2bk` file. If you only want some notes, export them as TextBundles into one folder.

## Import

1. Open the command palette.
2. For a backup, choose **Import provider export or files…** and pick the `.bear2bk` file. For TextBundles, choose **Import notes from folder…** and pick the folder that holds them.
3. In the preview, check that the format is **Bear**, then check the destination, the counts and the warnings.
4. Choose **Import**.

## What comes across

- Each note, titled after its TextBundle name, with its Markdown.
- Images stored in the bundle.
- Created and modified dates from Bear's metadata.
- Tags written in the note, including nested tags such as `#project/alpha` and multi-word tags such as `#two words#`.

## What does not

- Trashed notes are skipped and counted.
- Encrypted notes are skipped and listed as errors. Unlock them in Bear and export again to import them.
- Attachments other than images are skipped and listed.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
