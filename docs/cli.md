# Command line

`skriuw-cli` works on a workspace database without the app: inspect it, search
it, back it up and move it. Build it from the repository:

```bash
cargo build -p skriuw-cli --release --locked
```

Close the app before a command that writes. Commands exit 0 on success and 1 with
a message on standard error.

## Commands

| Command | What it does | Output |
| --- | --- | --- |
| `init <database>` | Creates an empty workspace | text |
| `check <database>` | Quick database check | text |
| `integrity <database>` | Full integrity check | `ok`, or an error |
| `seed <database>` | Adds a note that shows the editor's features | text |
| `snapshot <database>` | The whole workspace | **JSON** |
| `search <database> <query>` | The 20 best matches | **JSON** |
| `export <database> <archive.json>` | Writes a portable archive to a new file | **JSON file** |
| `import <database> <archive.json>` | Replaces the workspace, after a backup | text |
| `backup <database> <backup>` | Copies the database | text |
| `backup-rotate <database> <directory>` | Makes a scheduled backup when one is due | text |
| `backup-manifest <directory>` | Lists the scheduled backups | **JSON** |
| `restore <backup> <new-database>` | Restores into a new file | text |
| `swap-database <canonical> <candidate> <rollback>` | Replaces a database, keeping a rollback | text |
| `history-integrity <repository>` | Checks the note history | text |
| `history-rebuild-cache <database> <repository>` | Rebuilds the history list | text |

## Stable output

Only the JSON outputs are meant for scripts. The text outputs can change in any
release. Within `protocolVersion` 1 the fields below keep their names and types.
New fields can appear, so ignore the ones you do not know.

| Output | Fields |
| --- | --- |
| `snapshot` | `protocolVersion`, `activeNoteId`, `nodes`, `documents`, `settings`, `tags`, `people`, `tasks` |
| `snapshot` node | `id`, `kind`, `parentId`, `title` |
| `snapshot` document | `noteId`, `markdown`, `revision` |
| `search` hit | `noteId`, `title`, `snippet`, `score` |
| `backup-manifest` | `artifacts`, `pendingDeletions` |
| `export` | `archiveVersion`, `exportedAt`, `protocolVersion`, `nodes`, `documents` |

The full shape of a snapshot is in
`contracts/generated/workspace-snapshot.schema.json`.

A locked note's body is empty in every output.
