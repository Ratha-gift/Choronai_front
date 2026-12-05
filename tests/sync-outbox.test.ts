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

// A shop with a long sales history: 2,000 rows of ~200 bytes.
const oldSales = Array.from({ length: 2000 }, (_, index) => ({
  id: `old-${index}`,
  reference: `S-${index}`,
  note: "x".repeat(200),
}));
const newSale = { id: "sale-new", reference: "S-NEW", note: "" };

let commitBody = "";
const inFlight = new Promise<never>(() => {});
(globalThis as unknown as { fetch: unknown }).fetch = async (
  url: string,
  init?: { method?: string; body?: string },
) => {
  if ((init?.method ?? "GET") === "POST") {
    commitBody = init?.body ?? "";
    return inFlight; // the server answer never arrives during the test
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({
      initialized: true,
      backend: "laravel",
      revision: 1,
      data: {
        "choronai-sales-v1": oldSales,
        "choronai-customers-v1": [],
      },
    }),
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a sale outbox keeps ops, not the whole history", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { writeStored } = await import("../src/lib/store");

  await connectWorkspace("owner", true);
  writeStored("choronai-sales-v1", [], [...oldSales, newSale]);
  await sleep(30);

  const saved = storage.getItem("choronai-outbox-owner-" + session.getItem("choronai-client"))!;
  assert.ok(saved, "the outbox is on this device");
  assert.ok(saved.length < 20_000, `the outbox stays small (${saved.length} bytes)`);

  const outbox = JSON.parse(saved);
  assert.equal(outbox.queue.length, 1);
  const commit = outbox.queue[0];
  assert.equal(commit.changes["choronai-sales-v1"], undefined);
  assert.equal(commit.ops["choronai-sales-v1"].rows.upsert.length, 1);
  assert.equal(
    commit.ops["choronai-sales-v1"].rows.upsert[0].id,
    "sale-new",
  );

  // The wire payload carries only this sale's rows too.
  assert.ok(commitBody.length < 20_000);
  assert.ok(!commitBody.includes("old-1999"));
});
