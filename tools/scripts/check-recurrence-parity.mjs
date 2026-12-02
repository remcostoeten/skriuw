import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const target = process.env.CARGO_TARGET_DIR ?? `${root}/target`;

execFileSync(
  "cargo",
  [
    "build",
    "-p",
    "skriuw-recurrence",
    "--example",
    "parity",
    "--release",
    "--locked",
    "--target",
    "wasm32-unknown-unknown",
  ],
  { cwd: root, stdio: "inherit" },
);
const bytes = readFileSync(`${target}/wasm32-unknown-unknown/release/examples/parity.wasm`);
const { instance } = await WebAssembly.instantiate(bytes, {});
const hash = Array.from({ length: 32 }, (_, index) =>
  instance.exports.parity_byte(index).toString(16).padStart(2, "0"),
).join("");
const expected = readFileSync(`${root}/__tests__/fixtures/recurrence/parity.sha256`, "utf8").trim();
if (hash !== expected) {
  console.error(`recurrence differs on wasm32: ${hash}, expected ${expected}`);
  process.exit(1);
}
console.log(`recurrence matches on wasm32: ${hash}`);
