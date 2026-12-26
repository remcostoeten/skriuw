import assert from "node:assert/strict";
import { test } from "vitest";
import type { RemoteAiModelDirectory } from "@/contracts/ai";
import { remoteAiAccountLinks } from "@/features/ai/providers/remote/model";
import { removedModelFallback } from "@/features/ai/remote-sources";
import CATALOG from "../../../../../../crates/skriuw-ai-remote/models.json";

const DIRECTORY: RemoteAiModelDirectory = {
  pricingAsOf: "2026-12-26",
  models: ["first", "second"].map((modelId) => ({
    providerId: "groq",
    modelId,
    label: modelId,
    contextWindowTokens: null,
    inputPriceMicrosPerMtok: null,
    outputPriceMicrosPerMtok: null,
    source: "fetched",
  })),
};

test("a model the provider stopped offering falls back to its first one", () => {
  assert.deepEqual(removedModelFallback({ providerId: "groq", modelId: "gone" }, DIRECTORY), {
    providerId: "groq",
    modelId: "first",
  });
});

test("an offered model, another provider and no selection are left alone", () => {
  assert.equal(removedModelFallback({ providerId: "groq", modelId: "second" }, DIRECTORY), null);
  assert.equal(removedModelFallback({ providerId: "ollama", modelId: "llama3" }, DIRECTORY), null);
  assert.equal(removedModelFallback(null, DIRECTORY), null);
});

test("every catalog provider links to where its key is created", () => {
  for (const providerId of new Set(CATALOG.models.map((model) => model.providerId))) {
    const links = remoteAiAccountLinks(providerId);
    assert.ok(
      links.some((link) => link.label === "Get API key"),
      `${providerId} has no API key link`,
    );
    for (const link of links) {
      assert.equal(new URL(link.url).protocol, "https:");
    }
  }
  assert.deepEqual(remoteAiAccountLinks("unknown"), []);
});
