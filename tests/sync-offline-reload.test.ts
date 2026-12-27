import test from "node:test";
import assert from "node:assert/strict";

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
}

const storage = new MemoryStorage();
const session = new MemoryStorage();
(globalThis as unknown as { localStorage: MemoryStorage }).localStorage =
  storage;
(globalThis as unknown as { sessionStorage: MemoryStorage }).sessionStorage =
  session;
(globalThis as unknown as { window: unknown }).window = globalThis;
session.setItem("choronai-client", "client-reload");

storage.setItem(
  "choronai-outbox-owner-client-reload",
  JSON.stringify({
    revision: 10,
    appliedRevision: 10,
    queue: [
      {
        id: "queued-sale",
        revision: 10,
        offline: true,
        changes: {},
        ops: {
          "choronai-sales-v1": {
            rows: {
              upsert: [{ id: "sale-2", reference: "S-2", total: 200 }],
              remove: [],
            },
          },
          "choronai-customers-v1": {
            rows: {
              upsert: [{ id: "c-2", name: "Pending" }],
              remove: [],
            },
          },
        },
      },
    ],
    draft: {},
    draftBase: {},
  }),
);

(globalThis as unknown as { fetch: unknown }).fetch = async () => {
  throw new Error("offline");
};

test("a reload offline restores the saved snapshot and replays queued work", async () => {
  const { saveWorkspaceCache } = await import("../src/lib/workspace-cache");
  await saveWorkspaceCache("owner", 10, "scope", {
    "choronai-sales-v1": [
      { id: "sale-1", reference: "S-1", total: 100 },
    ],
    "choronai-customers-v1": [{ id: "c-1", name: "Old" }],
    "choronai-next-catalog-v1": [
      { id: "p-1", name: "Beef", quantity: 10 },
    ],
  });

  const sync = await import("../src/lib/sync");
  const { readStored } = await import("../src/lib/store");
  const { getProducts } = await import("../src/features/products/store");

  await sync.connectWorkspace("owner", true);

  const sales = readStored<{ id: string }[]>("choronai-sales-v1", []);
  assert.deepEqual(
    sales.map((row) => row.id),
    ["sale-1", "sale-2"],
  );
  const customers = readStored<{ id: string }[]>(
    "choronai-customers-v1",
    [],
  );
  assert.deepEqual(
    customers.map((row) => row.id),
    ["c-1", "c-2"],
  );
  // The cached catalog is still available to the POS while offline.
  assert.equal(getProducts()[0].name, "Beef");
  // The queued sale is still waiting for the server.
  assert.equal(sync.pendingItems().length, 1);
  assert.match(sync.pendingBackup(), /queued-sale/);
});
