import assert from "node:assert/strict";
import { test } from "vitest";
import { buildDocx } from "@/features/transfer/document/docx";
import { mathmlToOmml } from "@/features/transfer/document/omml";
import { crc32, zipStore } from "@/features/transfer/document/zip";

const decoder = new TextDecoder();

test("MathML fractions and powers become Word equation elements", () => {
  const omml = mathmlToOmml(
    '<math><semantics><mrow><mfrac><msup><mi>x</mi><mn>2</mn></msup><mn>2</mn></mfrac><mo>&lt;</mo></mrow><annotation encoding="application/x-tex">\\frac{x^2}{2}&lt;</annotation></semantics></math>',
  );
  assert.match(omml, /^<m:oMath><m:f><m:num><m:sSup><m:e>/);
  assert.match(omml, /<m:t xml:space="preserve">&lt;<\/m:t>/);
  assert.doesNotMatch(omml, /frac/);
});

test("the archive records each entry's checksum", () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
  const bytes = zipStore([{ name: "a.txt", data: new TextEncoder().encode("hi") }]);
  assert.deepEqual([...bytes.subarray(0, 4)], [0x50, 0x4b, 0x03, 0x04]);
});

test("a document embeds pictures and numbers ordered lists", async () => {
  const bytes = await buildDocx(
    [
      {
        kind: "figure",
        alt: "cat",
        asset: { mimeType: "image/png", bytes: new Uint8Array([9]), width: 4, height: 4 },
      },
      {
        kind: "list",
        ordered: true,
        start: 3,
        items: [[{ kind: "paragraph", align: "left", inlines: [] }]],
      },
    ],
    async () => null,
  );
  const text = decoder.decode(bytes);
  assert.match(text, /word\/media\/image1\.png/);
  assert.match(text, /<w:startOverride w:val="3"\/>/);
});
