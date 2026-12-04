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

// The workspace has branches and sales; a commit answer carries only the
// collections that commit touched (a POS sale: sales, members, customers…).
let askedPartial = false;
(globalThis as unknown as { fetch: unknown }).fetch = async (
  url: string,
  init?: { method?: string; body?: string },
) => {
  if ((init?.method ?? "GET") === "POST") {
    const body = JSON.parse(init?.body ?? "{}");
    askedPartial = body.partial === true;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        initialized: true,
        backend: "laravel",
        revision: body.revision + 1,
        ...(askedPartial
          ? {
              partial: true,
              data: { "choronai-sales-v1": [{ id: "sale-server" }] },
            }
          : {}),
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
        "choronai-sales-v1": [{ id: "sale-old" }],
        "choronai-branches-v1": [{ id: "branch-1", name: "Central" }],
      },
    }),
  };
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a partial commit answer merges instead of wiping the other collections", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { readStored, writeStored } = await import("../src/lib/store");
  const { SEED } = await import("../src/data/seed");

  await connectWorkspace("owner", true);
  writeStored("choronai-sales-v1", SEED.sales, [
    { id: "sale-local", reference: "S-LOCAL" },
  ]);
  await sleep(60);

  assert.equal(
    askedPartial,
    true,
    "the browser asks for the touched collections",
  );
  // The touched collection takes the server's rows…
  const sales = readStored("choronai-sales-v1", SEED.sales) as {
    id: string;
  }[];
  assert.deepEqual(
    sales.map((row) => row.id),
    ["sale-server"],
  );
  // …and the collections the answer did not list stay as they were.
  const branches = readStored("choronai-branches-v1", SEED.branches) as {
    id: string;
  }[];
  assert.equal(branches[0].id, "branch-1");
  assert.ok(storage.getItem("choronai-branches-v1"));
});
