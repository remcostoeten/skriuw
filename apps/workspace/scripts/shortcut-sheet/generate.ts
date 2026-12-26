import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { shortcutHelpGroups, type ShortcutHelpRow } from "../../src/commands/help-model";

const path = resolve(import.meta.dirname, "../../../../docs/shortcuts.md");
const check = process.argv.includes("--check");

function cell(text: string): string {
  return text.replaceAll("|", "\\|");
}

function keys(row: ShortcutHelpRow | undefined): string {
  if (!row) return "";
  return row.combos.map((combo) => cell(combo.steps.join(" then "))).join(" or ");
}

const onMac = new Map(
  shortcutHelpGroups({ overrides: {}, platform: "mac" })
    .flatMap((group) => group.rows)
    .map((row) => [row.id, row]),
);

const sections = shortcutHelpGroups({ overrides: {}, platform: "linux" }).map(
  ({ group, rows }) => `## ${group}

| Action | Windows and Linux | macOS | When |
| --- | --- | --- | --- |
${rows.map((row) => `| ${cell(row.label)} | ${keys(row)} | ${keys(onMac.get(row.id))} | ${cell(row.when ?? "")} |`).join("\n")}
`,
);

const contents = `# Keyboard shortcuts

The default bindings, generated from the same list the app uses. In the app,
\`mod+/\` shows them with your own changes. Print this page from the browser for a
paper copy.

${sections.join("\n")}`;

if ((existsSync(path) ? readFileSync(path, "utf8") : undefined) !== contents) {
  if (check) {
    console.error(
      `${relative(process.cwd(), path)} is out of date. Run \`bun apps/workspace/scripts/shortcut-sheet/generate.ts\`.`,
    );
    process.exit(1);
  }
  writeFileSync(path, contents);
  console.log(`wrote ${relative(process.cwd(), path)}`);
}
