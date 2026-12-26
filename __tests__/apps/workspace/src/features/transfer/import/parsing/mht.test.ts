import { expect, test } from "vitest";
import { parseMht } from "@/features/transfer/import/parsing/mht";

const boundary = "part";

function document(encoding: string, charset: string, body: string): string {
  return [
    "MIME-Version: 1.0",
    "Content-Type: multipart/related;",
    `\tboundary="${boundary}"`,
    "",
    "Preamble",
    `--${boundary}`,
    `Content-Type: text/html; charset="${charset}"`,
    `Content-Transfer-Encoding: ${encoding}`,
    "Content-ID: <page>",
    "",
    body,
    `--${boundary}--`,
    "",
  ].join("\r\n");
}

test("decodes quoted-printable bytes and soft line breaks", () => {
  const [part] = parseMht(document("quoted-printable", "utf-8", "caf=C3=A9 au=\r\n lait")) ?? [];

  expect(part?.contentType).toBe("text/html");
  expect(part?.contentId).toBe("page");
  expect(part?.text()).toBe("café au lait");
});

test("falls back to windows-1252 when bytes labelled us-ascii are not UTF-8", () => {
  const [part] = parseMht(document("quoted-printable", "us-ascii", "It=92s")) ?? [];

  expect(part?.text()).toBe("It\u2019s");
});

test("returns null bytes for broken base64", () => {
  const [part] = parseMht(document("base64", "utf-8", "!!!")) ?? [];

  expect(part?.bytes()).toBeNull();
});

test("rejects text without a MIME content type", () => {
  expect(parseMht("# Just a note")).toBeNull();
});
