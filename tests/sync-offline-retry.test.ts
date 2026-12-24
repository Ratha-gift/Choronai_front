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

let revision = 1;
let failNextPost = true;
const customers: { id: string; name: string }[] = [];
const posts: {
  headers: Record<string, string>;
  body: Record<string, unknown>;
}[] = [];

(globalThis as unknown as { fetch: unknown }).fetch = async (
  url: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> },
) => {
  if (init?.method === "POST") {
    const body = JSON.parse(init.body ?? "{}");
    posts.push({ headers: init.headers ?? {}, body });
    if (failNextPost) {
      failNextPost = false;
      throw new Error("network down");
    }
    revision++;
    const upsert =
      (
        body.ops as
          | Record<string, { rows?: { upsert?: typeof customers } }>
          | undefined
      )?.["choronai-customers-v1"]?.rows?.upsert ?? [];
    customers.push(...upsert);
    return response({
      initialized: true,
      backend: "laravel",
      revision,
      patch: true,
      data: { "choronai-customers-v1": customers },
      removed: {},
      full: {},
    });
  }
  if (String(url).includes("since="))
    return response({
      initialized: true,
      backend: "laravel",
      revision,
      delta: true,
      data: { "choronai-customers-v1": customers },
      removed: {},
      full: {},
    });
  return response({
    initialized: true,
    backend: "laravel",
    revision,
    data: { "choronai-customers-v1": customers },
  });
};

test("a failed save is retried as offline and an online save is not", async () => {
  const sync = await import("../src/lib/sync");
  const { writeStored } = await import("../src/lib/store");

  await sync.connectWorkspace("owner", true);

  // The network drops after the change is queued.
  writeStored("choronai-customers-v1", [], [
    { id: "c-1", name: "Waiting" },
  ]);
  for (let i = 0; i < 50 && sync.pendingItems().length; i++) await sleep(10);
  // One failed attempt is enough to see the queue flagged offline.
  const outbox = JSON.parse(
    storage.getItem(
      `choronai-outbox-owner-${session.getItem("choronai-client")}`,
    )!,
  );
  assert.equal(outbox.queue[0].offline, true);
  assert.equal(posts[0].headers["X-Choronai-Offline"], undefined);
  assert.equal("offline" in posts[0].body, false);

  // When the server answers again, the retry tells it this work was offline.
  await sync.flush();
  assert.equal(posts.length, 2);
  assert.equal(posts[1].headers["X-Choronai-Offline"], "1");
  assert.equal("offline" in posts[1].body, false);
  assert.equal(sync.pendingItems().length, 0);

  // A normal online save does not carry the offline marker.
  writeStored("choronai-customers-v1", [], [
    ...customers,
    { id: "c-2", name: "Online" },
  ]);
  for (let i = 0; i < 50 && posts.length < 3; i++) await sleep(10);
  assert.equal(posts.length, 3);
  assert.equal(posts[2].headers["X-Choronai-Offline"], undefined);
});
