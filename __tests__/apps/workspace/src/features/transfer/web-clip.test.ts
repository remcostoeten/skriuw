import { expect, test } from "vitest";
import { planWebClip, type WebClip } from "@/features/transfer/web-clip";

function ids(): () => string {
  let next = 0;
  return () => `id-${(next += 1)}`;
}

function clip(overrides: Partial<WebClip> = {}): WebClip {
  return {
    title: "A page",
    url: new URL("https://example.com/a"),
    markdown: "Body",
    tags: [],
    ...overrides,
  };
}

function sourceAddress(url: URL): unknown {
  const plan = planWebClip(clip({ url }), 1_000, ids(), []);
  const source = plan.operations.find((operation) => operation.type === "set_note_property");
  return source?.type === "set_note_property" ? source.property.value : null;
}

test("plans a note with the title as heading and the address as its source", () => {
  const plan = planWebClip(clip(), 1_000, ids(), []);

  const create = plan.operations.find((operation) => operation.type === "create_note");
  expect(create?.type === "create_note" && create.title).toBe("A page");
  const save = plan.contentOperations.find((operation) => operation.type === "save_document");
  expect(save?.type === "save_document" && save.markdown).toBe("# A page\n\nBody");
  expect(
    plan.sourcePropertyOperations.map(
      (operation) => operation.type === "set_note_property" && operation.property.name,
    ),
  ).toEqual(["Imported"]);
});

test("shortens an address too long for a property", () => {
  expect(sourceAddress(new URL(`https://example.com/a?${"q".repeat(3_000)}`))).toMatchObject({
    type: "url",
    value: "https://example.com/a",
  });
});
