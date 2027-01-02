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

const calls: string[] = [];
const plain = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });

(globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
  calls.push(url);
  if (url.includes("stale=1")) {
    return plain({
      initialized: true,
      backend: "laravel",
      revision: 4,
      scope: "scope-a",
      data: {
        "choronai-sales-v1": [
          { id: "sale-online", reference: "ONL/001", online: true },
          { id: "sale-pos", reference: "INV/001", online: false },
        ],
      },
    });
  }
  if (url.includes("since=4")) {
    return plain({
      initialized: true,
      backend: "laravel",
      revision: 4,
      unchanged: true,
    });
  }
  throw new Error(`unexpected request ${url}`);
};

test("a cached snapshot from before the online flag is replaced by a fresh one", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { readStored } = await import("../src/lib/store");
  const { SEED } = await import("../src/data/seed");
  const { saveWorkspaceCache } = await import("../src/lib/workspace-cache");

  await saveWorkspaceCache("shape-user", 3, "scope-a", {
    "choronai-sales-v1": [{ id: "legacy-sale", reference: "Old" }],
  });

  await connectWorkspace("shape-user", true);
  assert.deepEqual(calls, ["/api/workspace?stale=1"]);
  const sales = readStored("choronai-sales-v1", SEED.sales) as {
    id: string;
    online?: boolean;
  }[];
  assert.deepEqual(
    sales.map((row) => row.id),
    ["sale-online", "sale-pos"],
  );
  assert.equal(sales[0].online, true);
  assert.equal(sales[1].online, false);
});
