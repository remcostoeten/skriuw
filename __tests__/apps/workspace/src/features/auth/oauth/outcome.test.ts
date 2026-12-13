import assert from "node:assert/strict";
import { test } from "vitest";
import { providerErrorMessage, providerRefusal } from "@/features/auth/oauth/outcome";

test("an email that already has a password account points to password sign-in", () => {
  assert.match(providerErrorMessage("account_not_linked"), /email and password/);
});

test("an unknown or missing code still gives a message", () => {
  assert.equal(providerErrorMessage("invalid_code"), providerErrorMessage());
});

test("only a refused link with a token can be connected after a password sign-in", () => {
  assert.equal(providerRefusal("account_not_linked", "t1").linkToken, "t1");
  assert.equal(providerRefusal("account_not_linked").linkToken, undefined);
  assert.equal(providerRefusal("access_denied", "t1").linkToken, undefined);
});
