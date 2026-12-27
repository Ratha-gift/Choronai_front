import test from "node:test";
import assert from "node:assert/strict";

test("offline mode hands other pages over to the POS", async () => {
  const { shouldOpenPos } = await import("../src/lib/offline-pos");
  assert.equal(shouldOpenPos("/", true, true), true);
  assert.equal(shouldOpenPos("/sales/pos-sales", true, true), true);
  assert.equal(shouldOpenPos("/login", true, true), true);
  assert.equal(shouldOpenPos("/pos", true, true), false);
  // A user who cannot sell is not sent to the POS.
  assert.equal(shouldOpenPos("/", true, false), false);
  // Online, the back office stays open.
  assert.equal(shouldOpenPos("/", false, true), false);
});
