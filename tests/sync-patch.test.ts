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

// The server answers a save with only the rows it wrote.
let askedPatch = false;
(globalThis as unknown as { fetch: unknown }).fetch = async (
  url: string,
  init?: { method?: string; body?: string },
) => {
  if ((init?.method ?? "GET") === "POST") {
    const body = JSON.parse(init?.body ?? "{}");
    askedPatch = body.patch === true;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        initialized: true,
        backend: "laravel",
        revision: body.revision + 1,
        patch: true,
        data: { "choronai-sales-v1": [{ id: "sale-b", reference: "B-saved" }] },
        removed: { "choronai-sales-v1": ["sale-a"] },
        full: { "choronai-branches-v1": [{ id: "branch-2", name: "Riverside" }] },
      }),
    };
  }
  return {
    ok: true,
    status: 200,
    json: async () => ({
      initialized: true,
      backend: "laravel",
      revision: 1,
      data: {
        "choronai-sales-v1": [
          { id: "sale-a", reference: "A" },
          { id: "sale-b", reference: "B" },
        ],
        "choronai-branches-v1": [{ id: "branch-1", name: "Central" }],
        "choronai-customers-v1": [{ id: "customer-1", name: "Sokha" }],
      },
    }),
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a patched commit answer merges rows by id instead of replacing the history", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { readStored, writeStored } = await import("../src/lib/store");
  const { SEED } = await import("../src/data/seed");

  await connectWorkspace("owner", true);
  writeStored("choronai-sales-v1", SEED.sales, [
    { id: "sale-a", reference: "A" },
    { id: "sale-b", reference: "B" },
    { id: "sale-c", reference: "C-local" },
  ]);
  await sleep(60);

  assert.equal(askedPatch, true, "the browser asks for only its rows back");
  const sales = readStored("choronai-sales-v1", SEED.sales) as {
    id: string;
    reference?: string;
  }[];
  // Removed rows leave, the written row is taken from the server, and the
  // rows that did not travel stay local.
  assert.deepEqual(
    sales.map((row) => row.id),
    ["sale-b", "sale-c"],
  );
  assert.equal(sales[0].reference, "B-saved");
  // `full` collections are replaced, untouched collections stay.
  const branches = readStored("choronai-branches-v1", SEED.branches) as {
    id: string;
  }[];
  assert.deepEqual(
    branches.map((row) => row.id),
    ["branch-2"],
  );
  const customers = readStored("choronai-customers-v1", SEED.customers) as {
    id: string;
  }[];
  assert.equal(customers[0].id, "customer-1");
});
