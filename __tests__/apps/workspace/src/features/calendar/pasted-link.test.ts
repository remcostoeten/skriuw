import assert from "node:assert/strict";
import { test } from "vitest";
import { pastedLink } from "@/features/calendar/pasted-link";

test("a link leaves the text around it behind", () => {
  const cases = [
    ["Abonneren <https://example.com/calendar.ics>", "https://example.com/calendar.ics"],
    ["Subscribe:\nhttps://example.com/calendar.ics.", "https://example.com/calendar.ics"],
    ["(webcal://example.com/feed/abc)", "webcal://example.com/feed/abc"],
    ["https://example.com/feed/abc123\nGroeten, Bob", "https://example.com/feed/abc123"],
    ["https://example.com/feed/abc123\n\nBob", "https://example.com/feed/abc123"],
    ["https://example.com/feed/abc123 and\nmore", "https://example.com/feed/abc123"],
    ["https://example.com/calendar.ics\nBob", "https://example.com/calendar.ics"],
    [
      "https://example.com/calendar.ics?token=abc\nThanks,",
      "https://example.com/calendar.ics?token=abc",
    ],
    ["https://example.com/feed/abc\nBob", "https://example.com/feed/abc"],
    ["<https://example.com/feed/abc!>", "https://example.com/feed/abc!"],
    ["<https://example.com/feed/(abc)>.", "https://example.com/feed/(abc)"],
  ] as const;
  for (const [text, link] of cases) assert.equal(pastedLink(text), link);
  assert.equal(pastedLink("no link\nhere"), null);
});

test("a single link wrapped over lines is joined", () => {
  const cases = [
    ["https://example.com/cal.ics?sig=abc\ndef", "https://example.com/cal.ics?sig=abcdef"],
    ["https://example.com/a\r\n  b\r\nc.ics\r\nBob", "https://example.com/abc.ics"],
    ["<https://example.com/feed/ab\ncd>\nBob", "https://example.com/feed/abcd"],
    ["<https://example.com/feed/ab\ncd!>", "https://example.com/feed/abcd!"],
  ] as const;
  for (const [text, link] of cases) assert.equal(pastedLink(text), link);
});

test("of several links the .ics file wins and nothing is joined", () => {
  assert.equal(
    pastedLink("https://example.com/calendar.html\nhttps://example.com/calendar.ics?s=1\nBob"),
    "https://example.com/calendar.ics?s=1",
  );
  assert.equal(
    pastedLink("https://example.com/one\nhttps://example.com/two"),
    "https://example.com/one",
  );
});
