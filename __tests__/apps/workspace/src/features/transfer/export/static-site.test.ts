import assert from "node:assert/strict";
import { test } from "vitest";
import { buildStaticSite } from "@/features/transfer/export/static-site";
import { buildNodeIndex } from "@skriuw/renderer-core/store/tree";
import type { WorkspaceImage, WorkspaceNode } from "@skriuw/renderer-core/contracts/workspace";
import type { DocumentRecord } from "@skriuw/renderer-core/store/types";

function math(tex: string) {
  return `<math>${tex}</math>`;
}

function text(value: string, marks?: unknown[]) {
  return { type: "text", text: value, ...(marks ? { marks } : {}) };
}

function record(noteId: string, content: unknown[]): DocumentRecord {
  return {
    noteId,
    documentJson: { type: "doc", content },
    markdown: "",
    revision: 1,
    wordCount: 0,
    hasLosslessMarkdown: true,
  };
}

function fixture(lockedIds: readonly string[] = []) {
  const listed = [
    { id: "root", parentId: null, kind: "folder", title: "Trips" },
    { id: "plan", parentId: "root", kind: "note", title: "Plan" },
    { id: "twin", parentId: "root", kind: "note", title: "plan" },
    { id: "diary", parentId: "root", kind: "note", title: "Secret diary" },
    { id: "vault", parentId: "root", kind: "folder", title: "Vault" },
    { id: "pin", parentId: "vault", kind: "note", title: "Door codes" },
    { id: "past", parentId: "root", kind: "folder", title: "Past" },
    { id: "rome", parentId: "past", kind: "note", title: "Rome" },
  ] as const;
  const sourceNodes = new Map(
    listed.map((node) => [
      node.id,
      { ...node, lockedAt: lockedIds.includes(node.id) ? 1 : null } as unknown as WorkspaceNode,
    ]),
  );
  const documents = new Map<string, DocumentRecord>([
    [
      "plan",
      record("plan", [
        {
          type: "paragraph",
          content: [
            text("<script>alert(1)</script> "),
            text("bad", [{ type: "link", attrs: { href: "javascript:alert(1)" } }]),
            { type: "mention_ref", attrs: { kind: "note", id: "rome", label: "Old name" } },
            { type: "mention_ref", attrs: { kind: "note", id: "diary", label: "Secret diary" } },
            { type: "image_ref", attrs: { id: "map", alt: "Map" } },
          ],
        },
      ]),
    ],
    [
      "rome",
      record("rome", [
        {
          type: "paragraph",
          content: [{ type: "mention_ref", attrs: { kind: "note", id: "plan", label: "Plan" } }],
        },
      ]),
    ],
    ["diary", record("diary", [{ type: "image_ref", attrs: { id: "scan" } }])],
  ]);
  const images = new Map(
    ["map", "scan"].map((id) => [
      id,
      { id, contentHash: `hash-${id}`, mimeType: "image/png" } as unknown as WorkspaceImage,
    ]),
  );
  return { ...buildNodeIndex(listed), sourceNodes, documents, images };
}

function pages(site: ReturnType<typeof buildStaticSite>): Map<string, string> {
  return new Map(site?.entries.map((entry) => [entry.relativePath, entry.markdown ?? ""]));
}

test("writes one page per note and an index per folder with unique file names", () => {
  const site = buildStaticSite(fixture(), "root", math);

  assert.equal(site?.folderName, "trips-site");
  assert.deepEqual([...pages(site).keys()].sort(), [
    "images/map.png",
    "images/scan.png",
    "index.html",
    "past/index.html",
    "past/rome.html",
    "plan-2.html",
    "plan.html",
    "secret-diary.html",
    "style.css",
    "vault/door-codes.html",
    "vault/index.html",
  ]);
});

test("leaves locked notes and folders out of pages, indexes, links and images", () => {
  const site = buildStaticSite(fixture(["diary", "vault", "pin"]), "root", math);
  const written = pages(site);
  const everything = [...written.values()].join("\n");

  assert.equal(site?.lockedCount, 2);
  assert.equal(written.has("images/scan.png"), false);
  assert.doesNotMatch(everything, /Secret diary|Vault|Door codes|secret-diary/);
  assert.match(written.get("plan.html") ?? "", /Locked note/);
});

test("escapes text, drops unsafe links and keeps internal links relative", () => {
  const written = pages(buildStaticSite(fixture(), "root", math));
  const plan = written.get("plan.html") ?? "";

  assert.match(plan, /&lt;script&gt;/);
  assert.doesNotMatch(plan, /<script|javascript:/);
  assert.match(plan, /href="past\/rome.html">Rome</);
  assert.match(plan, /src="images\/map.png"/);
  assert.match(written.get("past/rome.html") ?? "", /href="\.\.\/plan.html">Plan</);
  assert.match(written.get("past/rome.html") ?? "", /href="\.\.\/style.css"/);
});

test("refuses a locked or missing folder", () => {
  assert.equal(buildStaticSite(fixture(["root"]), "root", math), null);
  assert.equal(buildStaticSite(fixture(), "plan", math), null);
});
