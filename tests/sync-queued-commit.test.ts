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

const response = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const posts: { revision: number; patch?: boolean }[] = [];
let sinceAsked = "";
let releaseFirst: (value: unknown) => void = () => {};
const firstHeld = new Promise((resolve) => {
  releaseFirst = resolve;
});

(globalThis as unknown as { fetch: unknown }).fetch = async (
  url: string,
  init?: { method?: string; body?: string },
) => {
  if ((init?.method ?? "GET") === "POST") {
    const body = JSON.parse(init?.body ?? "{}");
    posts.push({ revision: body.revision, patch: body.patch });
    if (posts.length === 1) {
      await firstHeld;
      return response({
        initialized: true,
        backend: "laravel",
        revision: 11,
        patch: true,
        data: {
          "choronai-saleReturns-v1": [{ id: "server-return", saleId: "sale-a" }],
          "choronai-memberCards-v1": [{ id: "card-1", points: 866 }],
          "choronai-sales-v1": [{ id: "sale-a", returned: 1000 }],
        },
        removed: { "choronai-saleReturns-v1": ["temp-return"] },
        full: {},
      });
    }
    return response({
      initialized: true,
      backend: "laravel",
      revision: 12,
      patch: true,
      data: { "choronai-customers-v1": [{ id: "cust-2", name: "New" }] },
      removed: {},
      full: {},
    });
  }
  if (url.includes("since=")) {
    sinceAsked = url;
    return response({
      initialized: true,
      backend: "laravel",
      revision: 12,
      delta: true,
      data: {
        "choronai-saleReturns-v1": [{ id: "server-return", saleId: "sale-a" }],
        "choronai-memberCards-v1": [{ id: "card-1", points: 866 }],
        "choronai-sales-v1": [{ id: "sale-a", returned: 1000 }],
      },
      removed: { "choronai-saleReturns-v1": ["temp-return"] },
      full: {},
    });
  }
  return response({
    initialized: true,
    backend: "laravel",
    revision: 10,
    data: {
      "choronai-sales-v1": [{ id: "sale-a", returned: 0 }],
      "choronai-saleReturns-v1": [],
      "choronai-memberCards-v1": [{ id: "card-1", points: 860 }],
      "choronai-customers-v1": [{ id: "cust-1", name: "Sokha" }],
    },
  });
};

test("a commit answered while another is queued is not lost", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { readStored, writeStored } = await import("../src/lib/store");
  const { SEED } = await import("../src/data/seed");

  await connectWorkspace("owner", true);
  // First commit: a refund saved with a temporary browser id.
  writeStored("choronai-saleReturns-v1", [], [
    { id: "temp-return", saleId: "sale-a" },
  ]);
  await sleep(20);
  // A second change is sealed while the first commit is still in flight.
  writeStored("choronai-customers-v1", SEED.customers, [
    { ...SEED.customers[0], id: "cust-1", name: "Sokha" },
    { ...SEED.customers[0], id: "cust-2", name: "New" },
  ]);
  await sleep(20);
  releaseFirst(undefined);

  for (let i = 0; i < 50 && !sinceAsked; i++) await sleep(10);
  await sleep(20);

  assert.equal(posts.length, 2);
  assert.equal(posts[0].revision, 10);
  assert.equal(posts[1].revision, 11);
  assert.equal(sinceAsked, "/api/workspace?since=10");
  const returns = readStored(
    "choronai-saleReturns-v1",
    SEED.saleReturns ?? [],
  ) as { id: string }[];
  assert.deepEqual(
    returns.map((row) => row.id),
    ["server-return"],
  );
  const cards = readStored(
    "choronai-memberCards-v1",
    SEED.memberCards ?? [],
  ) as { id: string; points?: number }[];
  assert.equal(cards[0].points, 866);
  const sales = readStored("choronai-sales-v1", SEED.sales) as {
    id: string;
    returned?: number;
  }[];
  assert.equal(sales[0].returned, 1000);
  const customers = readStored(
    "choronai-customers-v1",
    SEED.customers,
  ) as { id: string }[];
  assert.deepEqual(
    customers.map((row) => row.id),
    ["cust-1", "cust-2"],
  );
});
