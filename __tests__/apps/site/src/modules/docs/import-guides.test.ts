import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { importGuides } from "@/modules/docs/import-guides";
import { docHref } from "@/modules/docs/pages";
import { repositoryPath } from "../../../../../support/paths";

describe("import guides", () => {
  it("has one markdown file for every guide and no orphan files", () => {
    const files = readdirSync(repositoryPath("docs/import")).sort();

    expect(files).toEqual(importGuides.map((guide) => `${guide.slug}.md`).sort());
  });

  it("serves every guide under /import/ with a title matching its document", () => {
    for (const guide of importGuides) {
      expect(docHref(guide)).toBe(`/import/${guide.slug}/`);
      expect(readFileSync(repositoryPath(guide.source), "utf8")).toContain(`# ${guide.title}\n`);
    }
  });
});
