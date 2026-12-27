import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { deferComponent } from "@/app/deferred-component";

function Greeting({ name }: { name: string }) {
  return createElement("p", null, name);
}

test("renders nothing until its code arrives and synchronously afterwards", async () => {
  const Surface = deferComponent(async () => Greeting);
  assert.equal(renderToStaticMarkup(createElement(Surface, { name: "note" })), "");
  await Surface.preload();
  assert.equal(renderToStaticMarkup(createElement(Surface, { name: "note" })), "<p>note</p>");
});

test("a failed load is logged and the next preload tries again", async () => {
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  let attempts = 0;
  const Surface = deferComponent(async () => {
    attempts += 1;
    if (attempts === 1) throw new Error("offline");
    return Greeting;
  });
  await Surface.preload();
  assert.equal(renderToStaticMarkup(createElement(Surface, { name: "note" })), "");
  assert.equal(report.mock.calls.length, 1);
  await Surface.preload();
  assert.equal(renderToStaticMarkup(createElement(Surface, { name: "note" })), "<p>note</p>");
  report.mockRestore();
});
