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
const plain = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...headers },
  });
const compressed = (body: unknown, headers: Record<string, string> = {}) =>
  new Response(new Uint8Array(gzipSync(Buffer.from(JSON.stringify(body)))), {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-choronai-encoding": "gzip",
      ...headers,
    },
  });

(globalThis as unknown as { fetch: unknown }).fetch = async (url: string) => {
  calls.push(url);
  if (url.includes("stale=1")) {
    return plain({
      initialized: true,
      backend: "laravel",
      revision: 1,
      scope: "scope-a",
      data: { "choronai-customers-v1": [{ id: "initial", name: "Initial" }] },
    });
  }
  if (url.includes("since=1")) {
    return compressed(
      {
        initialized: true,
        backend: "laravel",
        revision: 5,
        scope: "scope-a",
        data: {
          "choronai-customers-v1": [{ id: "reset-5", name: "Reset" }],
        },
      },
      { "x-workspace-current": "6" },
    );
  }
  if (url.includes("since=5")) {
    return plain(
      {
        initialized: true,
        backend: "laravel",
        revision: 6,
        scope: "scope-a",
        delta: true,
        since: 5,
        data: {
          "choronai-customers-v1": [{ id: "delta-6", name: "After reset" }],
        },
        removed: {},
        full: {},
      },
      { "x-workspace-current": "6" },
    );
  }
  if (url.includes("since=6")) {
    return compressed(
      {
        initialized: true,
        backend: "laravel",
        revision: 8,
        scope: "scope-a",
        data: {
          "choronai-customers-v1": [
            { id: "reconnect-8", name: "Reconnect" },
          ],
        },
      },
      { "x-workspace-current": "8" },
    );
  }
  throw new Error(`unexpected request ${url}`);
};

test("a gzip reset snapshot is applied on refresh and reconnect", async () => {
  const { connectWorkspace, refreshWorkspace } = await import(
    "../src/lib/sync"
  );
  const { readStored } = await import("../src/lib/store");
  const { SEED } = await import("../src/data/seed");

  await connectWorkspace("reset-owner", true);
  assert.deepEqual(calls, ["/api/workspace?stale=1"]);

  await refreshWorkspace();
  assert.deepEqual(calls, [
    "/api/workspace?stale=1",
    "/api/workspace?since=1",
    "/api/workspace?since=5",
  ]);
  const afterReset = readStored(
    "choronai-customers-v1",
    SEED.customers,
  ) as { id: string }[];
  assert.deepEqual(
    afterReset.map((row) => row.id),
    ["reset-5", "delta-6"],
  );

  // Simulate a saved browser snapshot at the revision the delta reached.
  const { saveWorkspaceCache } = await import("../src/lib/workspace-cache");
  await saveWorkspaceCache("reset-owner", 6, "scope-a", {
    "choronai-customers-v1": [{ id: "cached-6", name: "Cached" }],
  });
  await connectWorkspace("reset-owner", true);
  assert.equal(calls.at(-1), "/api/workspace?since=6");
  const afterReconnect = readStored(
    "choronai-customers-v1",
    SEED.customers,
  ) as { id: string }[];
  assert.deepEqual(
    afterReconnect.map((row) => row.id),
    ["reconnect-8"],
  );
});
