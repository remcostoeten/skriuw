import { describe, expect, it } from "vitest";
import {
  buildCatalog,
  catalogRefreshDue,
  type ModelsDevSource,
} from "../../../apps/sync/src/ai-catalog";

const CHAT = {
  name: "Model",
  cost: { input: 1, output: 2 },
  limit: { context: 1000 },
  modalities: { input: ["text"], output: ["text"] },
};

function source(models: { [id: string]: typeof CHAT & { status?: string } }): ModelsDevSource {
  return { google: { models } };
}

describe("AI catalog", () => {
  it("maps priced text models under the provider id Skriuw uses", () => {
    const { catalog } = buildCatalog(
      source({ good: CHAT, old: { ...CHAT, status: "deprecated" } }),
      null,
      "2026-12-26",
    );

    expect(catalog.models).toEqual([
      {
        providerId: "gemini",
        modelId: "good",
        label: "Model",
        contextWindowTokens: 1000,
        inputPriceMicrosPerMtok: 1_000_000,
        outputPriceMicrosPerMtok: 2_000_000,
      },
    ]);
    expect(catalog.deprecated).toEqual([{ providerId: "gemini", modelId: "old" }]);
  });

  it("keeps a model the source renamed and keeps the version when nothing changed", () => {
    const first = buildCatalog(source({ before: CHAT }), null, "2026-12-01");
    const renamed = buildCatalog(source({ after: CHAT }), first.catalog, "2026-12-02");
    const again = buildCatalog(source({ after: CHAT }), renamed.catalog, "2026-12-03");

    expect(renamed.catalog.models.map((model) => model.modelId)).toEqual(["after", "before"]);
    expect(renamed.report.missing).toEqual(["gemini/before"]);
    expect(again.changed).toBe(false);
    expect(again.catalog.pricingAsOf).toBe("2026-12-02");
  });

  it("refuses a document with nothing usable", () => {
    expect(() => buildCatalog({}, null, "2026-12-26")).toThrow();
  });

  it("refreshes once an hour on the shared cron", () => {
    expect(catalogRefreshDue(Date.UTC(2026, 11, 26, 4, 17))).toBe(true);
    expect(catalogRefreshDue(Date.UTC(2026, 11, 26, 4, 18))).toBe(false);
  });
});
