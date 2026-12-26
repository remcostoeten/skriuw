# Move from Joplin to Skriuw

Skriuw reads Joplin's RAW export, a folder of one file per item. The single-file JEX export is not read.

## Export from Joplin

Export as **RAW** and choose an empty folder.

## Import

1. Open the command palette and choose **Import notes from folder…**.
2. Choose the exported folder.
3. In the preview, check that the format is **Joplin**, then check the counts and warnings.
4. Choose **Import**.

## What comes across

- Notes with their titles, bodies, created and modified dates.
- Notebooks as nested folders.
- Tags.
- Links to images in the `resources` folder.

## What does not

- Deleted notes are skipped and counted.
- A resource that is missing from the export becomes text, and the report counts it.
- Resources other than images are skipped and listed.
- Alarms and note history are not imported.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
