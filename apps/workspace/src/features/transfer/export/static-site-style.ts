export const SITE_STYLESHEET = `:root {
  color-scheme: light dark;
  --ink: #1c1c1a;
  --muted: #6b6b66;
  --paper: #fdfdfb;
  --line: #e4e4de;
  --code: #f2f2ec;
}

@media (prefers-color-scheme: dark) {
  :root {
    --ink: #e8e8e3;
    --muted: #9b9b94;
    --paper: #161615;
    --line: #2f2f2c;
    --code: #222220;
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0 auto;
  max-width: 44rem;
  padding: 2rem 1.25rem 4rem;
  background: var(--paper);
  color: var(--ink);
  font: 1rem/1.65 system-ui, sans-serif;
  overflow-wrap: break-word;
}

a {
  color: inherit;
}

nav ol {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--muted);
  font-size: 0.875rem;
}

nav li + li::before {
  content: "/";
  margin-right: 0.5rem;
}

img,
video {
  max-width: 100%;
  height: auto;
}

blockquote {
  margin: 1rem 0;
  padding-left: 1rem;
  border-left: 2px solid var(--line);
  color: var(--muted);
}

code,
pre {
  background: var(--code);
  border-radius: 4px;
  font-family: ui-monospace, monospace;
  font-size: 0.9em;
}

code {
  padding: 0.1em 0.3em;
}

pre {
  padding: 0.75rem 1rem;
  overflow-x: auto;
}

pre code {
  padding: 0;
}

mark {
  color: #1c1c1a;
}

.table {
  overflow-x: auto;
}

table {
  border-collapse: collapse;
}

th,
td {
  padding: 0.35rem 0.75rem;
  border: 1px solid var(--line);
  text-align: left;
  vertical-align: top;
}

td > p,
th > p,
li > p,
.checks div > p {
  margin: 0;
}

.checks,
.toggles,
.pages {
  padding-left: 0;
  list-style: none;
}

.checks li {
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
}

.pages li {
  padding: 0.4rem 0;
  border-bottom: 1px solid var(--line);
}

.tag,
.omitted {
  color: var(--muted);
}

.omitted {
  font-style: italic;
}
`;
