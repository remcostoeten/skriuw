# How your data is stored

Skriuw keeps your workspace on your own device. This page says where it is, what an export contains, and how backups are checked.

## On the desktop

Your workspace is one SQLite database file. Each note is stored twice in it: as the structured document the editor opens, and as a Markdown copy that search, export and version history read. Folders, tasks, tags, properties and settings are in the same file.

Images and videos are separate files in a `blobs` folder next to the database. Version history is a Git repository that Skriuw writes in the background.

Settings, Data shows where the folder is and can move it. Moving copies the database, the media, the history and the backups, and leaves the old folder untouched.

## In the browser

The browser app keeps the workspace in your browser's own storage. It has no version history and makes no scheduled backups. Clearing the site's data deletes the workspace, so export an archive first.

## Archives

An archive is a single JSON file with your whole workspace: notes, folders, settings, tags, people, properties, templates, tasks, annotations and calendars. The desktop app includes your images. Locked notes are in it only as encrypted text.

An archive is versioned, and newer releases keep reading older ones. Tests import saved archives from earlier versions to hold that. See the [archive format decision](adr/0007-portable-workspace-archive.md) and the [data model](data-model.md).

You can also export notes as Markdown files in folders, which any editor can open.

## Backups

The desktop app makes a backup of the database at most every six hours, with the images it refers to. It keeps up to 28, for no longer than 30 days.

A backup only counts after it passes these checks:

- SQLite's integrity and foreign key checks
- the database schema matches the migrations Skriuw ships
- the contents load as a valid workspace

Skriuw records each file's size and SHA-256 hash, and removes an old backup only while both still match. Restoring builds a new database and checks it before it replaces your workspace. The [recovery guide](recovery.md) covers doing this from the command line.

## Sync and sharing

Nothing leaves your device until you turn on a feature that sends it, such as sync, a public link or remote AI. The [privacy page](https://skriuw.com/privacy/) lists what each one sends.
