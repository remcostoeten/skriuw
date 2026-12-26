# Move from Logseq to Skriuw

Skriuw reads a Logseq graph folder as it is on disk.

## Prepare the graph

Choose the folder that holds `pages` and `journals`. Nothing needs to be exported.

## Import

1. Open the command palette and choose **Import notes from folder…**.
2. Choose the graph folder.
3. In the preview, check that the format is **Logseq**, then check the counts and warnings. A graph is detected by the dated files in `journals`.
4. Choose **Import**.

## What comes across

- Pages from `pages`, with their page properties and tags.
- Journal files as journal days.
- `TODO` and `DONE` blocks as checklist items, with their scheduled or deadline date.
- Links between pages.
- Images that resolve inside the folder you chose.

## What does not

- Block references stay as `((id))` text.
- Queries stay as text.
- Block IDs and collapsed state are removed.
- Whiteboards and plugin data are not imported.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
