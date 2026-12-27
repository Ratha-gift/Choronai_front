import test from "node:test";
import assert from "node:assert/strict";

test("the workspace snapshot cache is per user", async () => {
  const { saveWorkspaceCache, loadWorkspaceCache, clearWorkspaceCache } =
    await import("../src/lib/workspace-cache");

  await saveWorkspaceCache("alice", 5, "scope-a", {
    "choronai-sales-v1": [{ id: "sale-a" }],
  });
  const loaded = await loadWorkspaceCache("alice");
  assert.equal(loaded?.revision, 5);
  assert.equal(loaded?.scope, "scope-a");
  assert.equal(
    (loaded?.data["choronai-sales-v1"] as { id: string }[])[0].id,
    "sale-a",
  );
  assert.equal(await loadWorkspaceCache("bob"), null);

  await clearWorkspaceCache("alice");
  assert.equal(await loadWorkspaceCache("alice"), null);
});
