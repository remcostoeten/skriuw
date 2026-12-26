import { expect, test } from "vitest";
import { parseClipRequest } from "@/features/agents/clip-request";

test("refuses clips without a web address or content", () => {
  expect(() => parseClipRequest({ markdown: "x" })).toThrow("url");
  expect(() => parseClipRequest({ url: "file:///etc/passwd", markdown: "x" })).toThrow("address");
  expect(() => parseClipRequest({ url: "javascript:alert(1)", markdown: "x" })).toThrow("address");
  expect(() => parseClipRequest({ url: "https://example.com", markdown: "   " })).toThrow(
    "content",
  );
});

test("falls back to the host name for a clip without a title", () => {
  const clip = parseClipRequest({ url: "https://example.com/a", markdown: "Body" });

  expect(clip.title).toBe("example.com");
  expect(clip.tags).toEqual([]);
});
