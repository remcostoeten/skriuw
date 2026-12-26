# Move from Evernote to Skriuw

Skriuw reads `.enex` files, the export format of Evernote.

## Export from Evernote

Export each notebook as an `.enex` file. Name the files after the notebooks, because the file name becomes the folder name.

## Import

1. For one notebook, open the command palette, choose **Import provider export or files…** and pick the `.enex` file.
2. For several notebooks, put the files in one folder and choose **Import notes from folder…**, or select them all in the file picker.
3. In the preview, check that the format is **Evernote**, then check the counts and warnings.
4. Choose **Import**.

## What comes across

- Each note with its title, tags, created and modified dates.
- Headings, lists, tables, links, code blocks, checkboxes, bold, italic and strikethrough.
- Images stored inside the export.
- A folder per notebook when you import more than one `.enex` file.

## What does not

- Attachments other than images become `(attachment)` placeholders, and the report counts them.
- Encrypted blocks cannot be read and are reported as errors.
- Colours, fonts and other visual styling are dropped.
- Notebook stacks, reminders and saved searches are not part of an `.enex` file.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
