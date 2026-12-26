import assert from "node:assert/strict";
import { test } from "vitest";
import { productSchema } from "@/features/editor/schema";
import {
  documentBlocks,
  type ExportAsset,
  type ExportResources,
} from "@/features/transfer/document/blocks";
import { htmlDocument } from "@/features/transfer/document/html";

const PICTURE: ExportAsset = {
  mimeType: "image/png",
  bytes: new Uint8Array([1, 2, 3]),
  width: 10,
  height: 5,
};

const resources: ExportResources = {
  image: async (id) => (id === "img-1" ? PICTURE : null),
  math: async () => "<math><mi>x</mi></math>",
  diagram: async () => PICTURE,
  drawing: async () => null,
};

const document = productSchema.nodeFromJSON({
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [
        { type: "text", text: "a <b>", marks: [{ type: "strong" }] },
        { type: "math_inline", attrs: { tex: "x" } },
        { type: "image_ref", attrs: { id: "img-1", alt: "cat" } },
        { type: "image_ref", attrs: { id: "gone", alt: "dog" } },
        {
          type: "text",
          text: "bad",
          marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
        },
      ],
    },
    {
      type: "code_block",
      attrs: { params: "mermaid" },
      content: [{ type: "text", text: "sequenceDiagram\n  A->>B: hi" }],
    },
    { type: "excalidraw", attrs: { scene: "{}" } },
  ],
});

test("math, diagrams and images are resolved into blocks", async () => {
  const blocks = await documentBlocks(document, resources);
  assert.deepEqual(
    blocks.map((block) => block.kind),
    ["paragraph", "figure", "placeholder"],
  );
});

test("the HTML file escapes text, inlines pictures, and drops unsafe links", async () => {
  const html = htmlDocument("T <t>", await documentBlocks(document, resources));
  assert.match(html, /<title>T &lt;t&gt;<\/title>/);
  assert.match(html, /<strong>a &lt;b&gt;<\/strong>/);
  assert.match(html, /<math><mi>x<\/mi><\/math>/);
  assert.match(html, /src="data:image\/png;base64,AQID" alt="cat"/);
  assert.match(html, /\[Missing image: dog\]/);
  assert.doesNotMatch(html, /javascript:/);
});
