import test from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";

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
const response = (body: unknown, headers: Record<string, string> = {}) => ({
  ok: true,
  status: 200,
  headers: new Headers(headers),
  json: async () => body,
});
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

(globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
  calls.push(url);
  if (url.includes("since=")) {
    const since = Number(url.split("since=")[1]);
    if (since >= 11) {
      return response({
        initialized: true,
        backend: "laravel",
        revision: 11,
        unchanged: true,
      });
    }
    return response({
      initialized: true,
      backend: "laravel",
      revision: 11,
      scope: "scope-a",
      delta: true,
      since: 10,
      data: {
        "choronai-sales-v1": [
          { id: "sale-new", reference: "New", online: false },
        ],
      },
      removed: {},
      full: {},
    });
  }
  const compressed = gzipSync(
    Buffer.from(
      JSON.stringify({
        initialized: true,
        backend: "laravel",
        revision: 10,
        scope: "scope-a",
        data: {
          "choronai-sales-v1": [
            { id: "sale-old", reference: "Old", online: false },
          ],
          "choronai-branches-v1": [{ id: "branch-1", name: "Central" }],
          "choronai-customers-v1": [{ id: "c-1", name: "Sokha" }],
        },
      }),
    ),
  );
  return new Response(new Uint8Array(compressed), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-encoding": "gzip",
      "x-choronai-encoding": "gzip",
      // The pre-rendered full snapshot is one revision behind; the browser
      // catches up with ?since=10 right after applying it.
      "x-workspace-current": "11",
    },
  });
};

test("a reload asks only for changes since the cached snapshot", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { readStored } = await import("../src/lib/store");
  const { SEED } = await import("../src/data/seed");

  await connectWorkspace("cache-owner", true);
  assert.deepEqual(calls.slice(0, 2), [
    "/api/workspace?stale=1",
    "/api/workspace?since=10",
  ]);
  assert.equal(calls.at(-1), "/api/workspace?since=10");
  // Let the best-effort snapshot write finish before the simulated reload.
  await sleep(30);

  await connectWorkspace("cache-owner", true);
  assert.equal(calls.at(-1), "/api/workspace?since=11");

  const sales = readStored("choronai-sales-v1", SEED.sales) as {
    id: string;
  }[];
  assert.deepEqual(
    sales.map((row) => row.id),
    ["sale-old", "sale-new"],
  );
  const customers = readStored(
    "choronai-customers-v1",
    SEED.customers,
  ) as { id: string }[];
  assert.equal(customers[0].id, "c-1");
});
