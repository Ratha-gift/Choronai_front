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

let savedBody: Record<string, unknown> | undefined;
(globalThis as unknown as { fetch: unknown }).fetch = async (
  url: string,
  init?: { method?: string; body?: string },
) => {
  if (url !== "/api/workspace" && url !== "/api/workspace?stale=1")
    return { ok: true, status: 200, json: async () => ({}) };
  if ((init?.method ?? "GET") === "POST") {
    const body = JSON.parse(init?.body ?? "{}");
    savedBody = body;
    const ops = (body.ops ?? {}) as Record<
      string,
      { rows?: { upsert?: Record<string, unknown>[] } }
    >;
    const row = ops["choronai-next-catalog-v1"]?.rows?.upsert?.[0] ?? {};
    return {
      ok: true,
      status: 200,
      json: async () => ({
        initialized: true,
        backend: "laravel",
        revision: body.revision + 1,
        patch: true,
        data: {
          "choronai-next-catalog-v1": [
            {
              id: row.id,
              name: row.name,
              sku: row.sku,
              category: row.category,
              price: 12000,
              prices: [{ group: "Area · Phnom Penh", price: 12000 }],
              promotions: [],
              image: "",
            },
          ],
        },
        removed: {},
        full: {},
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
      data: { "choronai-next-catalog-v1": [] },
    }),
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("Apply to Organization travels in the product workspace commit", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { saveProduct } = await import("../src/features/products/actions");
  const { readStored } = await import("../src/lib/store");

  await connectWorkspace("owner", true);
  saveProduct({
    name: "Apply test",
    sku: "APPLY-1",
    category: "Other",
    unit: "pcs",
    saleUnit: "pcs",
    purchaseUnit: "pcs",
    price: 12000,
    cost: 8000,
    quantity: 0,
    promotions: [],
    promotion: null,
    appliesTo: ["area-1", "area-2"],
    image: "",
    gallery: [],
    customFields: [],
    suppliers: [],
    comboItems: [],
    alertQuantity: 0,
  });
  await sleep(80);

  const ops = (savedBody?.ops ?? {}) as Record<
    string,
    { rows?: { upsert?: Record<string, unknown>[] } }
  >;
  const sent = ops["choronai-next-catalog-v1"]?.rows?.upsert?.[0];
  assert.deepEqual(sent?.appliesTo, ["area-1", "area-2"]);
  assert.deepEqual(sent?.promotions, []);
  assert.equal(savedBody?.patch, true);

  // The server row does not carry the request-only field, so merging the
  // answer clears it while keeping the Area price the server wrote.
  const rows = readStored("choronai-next-catalog-v1", []) as Record<
    string,
    unknown
  >[];
  assert.equal(rows.length, 1);
  assert.equal("appliesTo" in rows[0], false);
  assert.deepEqual(rows[0].prices, [
    { group: "Area · Phnom Penh", price: 12000 },
  ]);
});
