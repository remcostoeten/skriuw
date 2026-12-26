# Move from Obsidian to Skriuw

Skriuw reads your vault folder as it is on disk. You do not need to export anything from Obsidian, and the vault is not changed.

## Prepare the vault

A vault is an ordinary folder of Markdown files and attachments. Close any sync that is still writing to it, so the copy you import is complete.

## Import

1. Open the command palette and choose **Import notes from folder…**.
2. Choose the vault folder itself, not a single subfolder, so links and images between folders resolve.
3. In the preview, check that the format is **Obsidian**, then check the destination, the counts and the warnings.
4. Choose **Import**. Nothing changes before this step.

## What comes across

- The folder tree and every Markdown note.
- Titles, taken from a frontmatter `title`, then a leading `# heading`, then the file name.
- Simple frontmatter fields as typed note properties, and `tags` from frontmatter as tags.
- Wikilinks whose title matches exactly one note.
- Image embeds such as `![[diagram.png]]` when they match exactly one image file.
- Created and modified dates from the files.

## What does not

- The `.obsidian` settings folder, plugins and themes are ignored.
- Alias links like `[[target|label]]` and heading links like `[[target#heading]]` stay as text.
- Note embeds become plain links.
- An image embed that matches no file, or more than one, stays as text.
- A note with frontmatter too complex for properties keeps the whole file as written.
- `#tags` written in the body stay as text.
- Attachments other than PNG, JPEG, GIF, WebP and SVG images are skipped and listed.

See [import notes from another app](../provider-import.md) for re-imports and safety limits.
