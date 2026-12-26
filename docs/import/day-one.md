# Move from Day One to Skriuw

Skriuw reads Day One's JSON export and turns each entry into a journal entry.

## Export from Day One

Export a journal as JSON. You get a ZIP that holds a JSON file and a `photos` folder.

## Import

1. Open the command palette and choose **Import provider export or files…** for the ZIP, or **Import notes from folder…** for the extracted folder.
2. In the preview, check that the format is **Day One**, then check the counts and warnings.
3. Choose **Import**.

## What comes across

- Each entry on the day it was written, in the time zone it was written in.
- The text, tags and photos.
- The place name and the starred flag as note properties.
- Created and modified dates.

## What does not

- Videos, recordings, PDFs and weather are not imported, and the report counts the left out media.
- A day your journal already has keeps the imported entry as a regular note in a folder named after the journal file.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
