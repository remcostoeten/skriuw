import { createUpdateState } from "@/features/updates/update-state";
import { expect, test, vi } from "vitest";

test("publishes readiness once and runs the apply action once", async () => {
  const state = createUpdateState();
  const listener = vi.fn();
  const unsubscribe = state.subscribe(listener);
  const apply = vi.fn(async () => {});
  expect(state.getSnapshot()).toBeNull();

  state.offer({ platform: "web", apply });
  const ready = state.getSnapshot();
  state.offer({ platform: "web", apply });
  expect(state.getSnapshot()).toBe(ready);

  const first = state.apply();
  expect(state.getSnapshot()?.applying).toBe(true);
  await state.apply();
  await first;
  expect(apply).toHaveBeenCalledTimes(1);
  expect(listener).toHaveBeenCalledTimes(2);
  unsubscribe();
});

test("restores the same ready update when applying fails", async () => {
  const state = createUpdateState();
  const apply = vi.fn(async () => {});
  apply.mockRejectedValueOnce(new Error("Could not restart"));
  state.offer({ platform: "desktop", version: "0.57.0", apply });

  await expect(state.apply()).rejects.toThrow("Could not restart");
  expect(state.getSnapshot()).toEqual({
    applying: false,
    update: { platform: "desktop", version: "0.57.0", apply },
  });
  await state.apply();
  expect(apply).toHaveBeenCalledTimes(2);
});

test("a withdrawn offer clears the pill unless it is being applied", async () => {
  const state = createUpdateState();
  state.offer({ platform: "desktop", version: "1.0.0", apply: async () => {} });
  state.withdraw();
  expect(state.getSnapshot()).toBeNull();

  const applying = Promise.withResolvers<void>();
  state.offer({ platform: "desktop", version: "1.0.1", apply: () => applying.promise });
  const run = state.apply();
  state.withdraw();
  expect(state.getSnapshot()?.update.version).toBe("1.0.1");
  applying.resolve();
  await run;
});
