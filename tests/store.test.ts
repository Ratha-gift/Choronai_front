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
  clear() {
    this.map.clear();
  }
}

const storage = new MemoryStorage();
(globalThis as unknown as { localStorage: MemoryStorage }).localStorage =
  storage;
(globalThis as unknown as { window: unknown }).window = globalThis;

// Persistence is async (IndexedDB, or its localStorage fallback behind an
// awaited open), so let the fire-and-forget writes settle before asserting.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("laravel mode stops mirroring history into browser storage", async () => {
  const { applyRemote, markLaravelMode, readStored } = await import(
    "../src/lib/store"
  );
  const { SEED } = await import("../src/data/seed");

  // Leftovers from the old build: full history and the migration backup.
  storage.setItem("choronai-sales-v1", JSON.stringify([{ id: "old" }]));
  storage.setItem("choronai-migration-backup", "{}");
  markLaravelMode(true);

  assert.equal(storage.getItem("choronai-sales-v1"), null);
  assert.equal(storage.getItem("choronai-migration-backup"), null);

  // A history key with nothing stored starts empty, not with demo rows.
  const sales = readStored("choronai-sales-v1", SEED.sales) as unknown[];
  assert.equal(sales.length, 0);

  // A server snapshot keeps history in memory but writes small lists.
  applyRemote({
    "choronai-sales-v1": [{ id: "sale-1" }],
    "choronai-customers-v1": [{ id: "customer-1" }],
  });
  await flush();
  assert.equal(storage.getItem("choronai-sales-v1"), null);
  assert.ok(storage.getItem("choronai-customers-v1"));
  assert.equal(
    (readStored("choronai-sales-v1", SEED.sales) as { id: string }[])[0].id,
    "sale-1",
  );
});

test("demo mode still keeps every collection on this device", async () => {
  const { applyRemote, markLaravelMode, readStored } = await import(
    "../src/lib/store"
  );
  const { SEED } = await import("../src/data/seed");

  markLaravelMode(false);
  applyRemote({ "choronai-sales-v1": [{ id: "demo-1" }] });
  await flush();

  assert.ok(storage.getItem("choronai-sales-v1"));
  assert.equal(
    (readStored("choronai-sales-v1", SEED.sales) as { id: string }[])[0].id,
    "demo-1",
  );
});
