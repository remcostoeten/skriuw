#!/usr/bin/env node
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const app = resolve(import.meta.dirname, "../../apps/workspace");
const dist = join(app, "dist");
const budgetPath = join(app, "startup-budget.json");
const allowance = { files: 3, gzipRatio: 0.03 };

const worker = await readFile(join(dist, "sw.js"), "utf8");
// The build stamps the files the shell cannot start without into the worker.
const listed = /const PRECACHE_REQUIRED = (\[.*?\]);/.exec(worker);
if (!listed) {
  throw new Error("dist/sw.js has no startup file list; build the renderer first");
}
const names = JSON.parse(listed[1]).filter((name) => !name.endsWith(".wasm"));
let bytes = 0;
for (const name of names) {
  bytes += gzipSync(await readFile(join(dist, name)), { level: 9 }).byteLength;
}
const measured = { files: names.length, gzipKb: Math.round(bytes / 1024) };
await writeFile(join(dist, "startup-size.json"), `${JSON.stringify(measured)}\n`);

if (process.argv.includes("--update")) {
  await writeFile(budgetPath, `${JSON.stringify(measured, null, 2)}\n`);
}
const budget = JSON.parse(await readFile(budgetPath, "utf8"));
const limit = {
  files: budget.files + allowance.files,
  gzipKb: Math.round(budget.gzipKb * (1 + allowance.gzipRatio)),
};
process.stdout.write(
  `startup: ${measured.files} files (limit ${limit.files}), ${measured.gzipKb} KB gzip (limit ${limit.gzipKb})\n`,
);
if (measured.files > limit.files || measured.gzipKb > limit.gzipKb) {
  process.stdout.write(
    "The startup path grew. Load what first paint does not need lazily, or accept the new size with --update.\n",
  );
  process.exit(1);
}
