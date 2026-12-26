import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const baselinePath = join(root, "tools/oxlint/ratchet-baseline.txt");
const DIRECTORY_DEPTH = 5;

function findings() {
  const result = spawnSync(
    join(root, "node_modules/.bin/oxlint"),
    ["-c", ".oxlintrc.ratchet.json", "--format=json"],
    { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.error) throw result.error;
  return JSON.parse(result.stdout).diagnostics;
}

function keyOf(finding) {
  const rule = finding.code.replace(/^anti-slop\((.*)\)$/, "$1");
  const directory = dirname(finding.filename).split("/").slice(0, DIRECTORY_DEPTH).join("/");
  return `${rule}\t${directory}`;
}

function countBy(entries, key) {
  const counts = new Map();
  for (const [name, count] of entries) {
    counts.set(key(name), (counts.get(key(name)) ?? 0) + count);
  }
  return counts;
}

function ruleTotals(counts) {
  return countBy(counts, (name) => name.split("\t")[0]);
}

function readBaseline() {
  if (!existsSync(baselinePath)) return new Map();
  return new Map(
    readFileSync(baselinePath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [rule, directory, count] = line.split("\t");
        return [`${rule}\t${directory}`, Number(count)];
      }),
  );
}

function main() {
  const found = findings();
  const current = countBy(
    found.map((finding) => [keyOf(finding), 1]),
    (name) => name,
  );
  const baseline = readBaseline();
  const changed = [...new Set([...current.keys(), ...baseline.keys()])]
    .filter((name) => (current.get(name) ?? 0) !== (baseline.get(name) ?? 0))
    .sort();

  if (process.argv.includes("--update")) {
    const before = ruleTotals(baseline);
    const raised = [...ruleTotals(current)].filter(
      ([rule, count]) => before.size > 0 && count > (before.get(rule) ?? 0),
    );
    if (raised.length > 0) {
      for (const [rule, count] of raised) {
        process.stderr.write(`${rule}: ${before.get(rule) ?? 0} -> ${count}\n`);
      }
      process.stderr.write("The baseline only goes down. Fix the new findings instead.\n");
      process.exit(1);
    }
    const lines = [...current].map(([name, count]) => `${name}\t${count}`).sort();
    writeFileSync(baselinePath, `${lines.join("\n")}\n`);
    return;
  }

  if (changed.length === 0) return;
  for (const name of changed) {
    const was = baseline.get(name) ?? 0;
    const now = current.get(name) ?? 0;
    process.stderr.write(`${name.replace("\t", " in ")}: ${was} -> ${now}\n`);
    if (now > was) {
      for (const finding of found.filter((candidate) => keyOf(candidate) === name)) {
        process.stderr.write(`  ${finding.filename}:${finding.labels[0]?.span.line ?? 0}\n`);
      }
    }
  }
  process.stderr.write(
    "Lint ratchet changed. Fix new findings; after removing or moving findings run:\n" +
      "  node tools/scripts/check-lint-ratchet.mjs --update\n",
  );
  process.exit(1);
}

main();
