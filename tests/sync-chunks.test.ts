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
let phase: "initial" | "reload" = "initial";
const response = (body: unknown, headers: Record<string, string> = {}) => ({
  ok: true,
  status: 200,
  headers: new Headers(headers),
  json: async () => body,
});
const delta = (since: number, revision: number, sale: string, more = false) =>
  response({
    initialized: true,
    backend: "laravel",
    revision,
    scope: "scope-a",
    delta: true,
    since,
    ...(more ? { more: true } : {}),
    data: { "choronai-sales-v1": [{ id: sale, online: false }] },
    removed: {},
    full: {},
  });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

(globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
  calls.push(url);
  if (phase === "initial") {
    if (url === "/api/workspace?stale=1")
      return response(
        {
          initialized: true,
          backend: "laravel",
          revision: 10,
          scope: "scope-a",
          data: {
            "choronai-sales-v1": [{ id: "sale-old", online: false }],
            "choronai-branches-v1": [{ id: "branch-1", name: "Central" }],
          },
        },
        { "x-workspace-current": "12" },
      );
    if (url === "/api/workspace?since=10")
      return delta(10, 11, "sale-mid", true);
    if (url === "/api/workspace?since=11") return delta(11, 12, "sale-new");
  } else {
    if (url === "/api/workspace?since=12")
      return delta(12, 13, "sale-13", true);
    if (url === "/api/workspace?since=13") return delta(13, 14, "sale-14");
  }
  throw new Error(`Unexpected workspace request ${url}`);
};

test("a long catch-up follows every batch instead of reloading all sales", async () => {
  const { connectWorkspace } = await import("../src/lib/sync");
  const { readStored } = await import("../src/lib/store");
  const { SEED } = await import("../src/data/seed");

  await connectWorkspace("chunk-owner", true);
  assert.deepEqual(calls, [
    "/api/workspace?stale=1",
    "/api/workspace?since=10",
    "/api/workspace?since=11",
  ]);
  let sales = readStored("choronai-sales-v1", SEED.sales) as {
    id: string;
  }[];
  assert.deepEqual(
    sales.map((row) => row.id),
    ["sale-old", "sale-mid", "sale-new"],
  );
  await sleep(30);

  phase = "reload";
  await connectWorkspace("chunk-owner", true);
  assert.deepEqual(calls.slice(-2), [
    "/api/workspace?since=12",
    "/api/workspace?since=13",
  ]);
  sales = readStored("choronai-sales-v1", SEED.sales) as {
    id: string;
  }[];
  assert.deepEqual(
    sales.map((row) => row.id),
    ["sale-old", "sale-mid", "sale-new", "sale-13", "sale-14"],
  );
});
