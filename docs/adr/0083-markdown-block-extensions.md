# ADR-0083: Callouts and footnotes keep their portable Markdown spelling

- Status: accepted
- Date: 2026-12-26

## Context

Notes move between Skriuw, Obsidian, GitHub and plain editors. A block that
Skriuw renders in a special way must still read sensibly everywhere else and
must survive a round trip through raw Markdown without losing source.

## Decision

### Callouts

A callout is a blockquote whose first line is `[!kind]`, followed by an optional
`+` or `-` fold sign and an optional title, as Obsidian and GitHub alerts write
it. Other editors show a quote.

The document holds a `callout` node with the kind and fold sign as attributes.
Its first paragraph is the title and the remaining blocks are the body. The kind
is stored as written, so `[!NOTE]` stays `[!NOTE]`. Unknown kinds keep their
name and use the info tone.

The marker is recognised on the raw source, so an escaped `\[!note]` remains an
ordinary quote.

### Footnotes

References are `[^label]` and definitions `[^label]: text`, with further blocks
of a definition indented by four spaces. A reference is an inline atom and a
definition is a block that stays where the source put it. This replaces the
part of [ADR-0023](0023-lossless-markdown-transfer.md) that kept notes with
footnotes as raw source. Frontmatter still selects raw source.

A `[^label]` with no definition also becomes a reference, so it is written back
without the escapes plain text would need.

### Stored form for builds without these nodes

A released build cannot be patched, and it shows a note with one unknown node
as empty. Callouts, footnotes and [block embeds](0108-block-references-and-transclusion.md)
are therefore stored as nodes it already has, marked by the title of a link,
which it keeps:

| Node | Stored as |
| --- | --- |
| Callout | A quote whose title line starts with a linked `[!kind]` |
| Footnote reference | A linked `[^label]` |
| Footnote definition | A paragraph, or a quote when it holds more, starting with a linked `[^label]:` |
| Block embed | A paragraph with a linked `![[Note#^id]]` |

The editor turns these back into nodes when it loads a note. Text without the
marker link is never converted. Markdown keeps the portable spelling.

A document with a node, mark or attribute this build does not know opens
read-only from its stored Markdown, and no commit may replace it.

## Consequences

- Notes with these lines that an older build saved as quotes become callouts the
  next time their Markdown is parsed. Their Markdown does not change.
- Notes already stored as raw source because of footnotes stay that way until
  their source is edited or imported again.
- Definitions are written with a blank line between them.
- In a released build these read as quotes, paragraphs and links. Editing their
  raw Markdown there can turn a callout into a plain quote; the text stays.
- The fold sign is document data, so folding a callout saves the note, as
  collapsible lists do.
