import assert from "node:assert/strict";
import { test } from "vitest";
import {
  canFormatCode,
  formatCode,
  mapOffsetAcrossFormat,
} from "@/features/editor/code-blocks/format";

test("formats TypeScript", async () => {
  assert.equal(await formatCode("ts", "const a={b:1}"), "const a = { b: 1 };");
});

test("formats a PHP snippet without an opening tag and keeps it tagless", async () => {
  const formatted = await formatCode("php", "function a(){return 1;}");
  assert.ok(!formatted.includes("<?php"));
  assert.equal(formatted, "function a()\n{\n    return 1;\n}");
});

test("keeps the opening tag of a full PHP file", async () => {
  const formatted = await formatCode("php", "<?php\necho  1;");
  assert.ok(formatted.startsWith("<?php"));
  assert.ok(formatted.includes("echo 1;"));
});

test("only offers formatting for supported languages", () => {
  assert.equal(canFormatCode("php"), true);
  assert.equal(canFormatCode("tsx extra"), true);
  assert.equal(canFormatCode("rust"), false);
  assert.equal(canFormatCode(""), false);
});

test("rejects code that does not parse", async () => {
  await assert.rejects(formatCode("json", "{ not json"));
});

test("the caret keeps its place in the code across formatting", () => {
  assert.equal(mapOffsetAcrossFormat("a={b:1}", "a = { b: 1 };", 7), 12);
  assert.equal(mapOffsetAcrossFormat("a={b:1}", "a = { b: 1 };", 1), 1);
  assert.equal(mapOffsetAcrossFormat("a={b:1}", "a = { b: 1 };", 0), 0);
});
