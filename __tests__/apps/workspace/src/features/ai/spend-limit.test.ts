import assert from "node:assert/strict";
import { test } from "vitest";
import type { AiUsageAggregate } from "@/contracts/ai";
import { spendLimit, spendWarning } from "@/features/ai/spend-limit";

function bucket(providerId: string, costMicros: number, estimated = false): AiUsageAggregate {
  return { providerId, costMicros, estimated } as unknown as AiUsageAggregate;
}

test("a warning appears once the provider's own cost reaches its limit", () => {
  const usage = [bucket("openai", 3_000_000), bucket("anthropic", 9_000_000)];
  assert.equal(spendWarning(5, usage, "openai"), null);
  assert.equal(
    spendWarning(5, [...usage, bucket("openai", 2_500_000, true)], "openai"),
    "about $5.50 spent on openai in 30 days, over your $5 warning",
  );
});

test("only a positive amount counts as a limit", () => {
  function settings(limit: number) {
    return { aiSpendLimits: { openai: limit } };
  }
  assert.equal(spendLimit(settings(2) as never, "openai"), 2);
  assert.equal(spendLimit(settings(0) as never, "openai"), null);
  assert.equal(spendLimit({} as never, "openai"), null);
});
