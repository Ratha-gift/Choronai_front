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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const json = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

type Mode =
  | "ok"
  | "workspace-503"
  | "workspace-throws"
  | "all-throws"
  | "health-only-throws"
  | "post-500";
let mode: Mode = "ok";
let revision = 10;
const posts: {
  headers: Record<string, string>;
  body: Record<string, unknown>;
}[] = [];
const customers: { id: string; name: string }[] = [];

(globalThis as unknown as { fetch: unknown }).fetch = async (
  url: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> },
) => {
  const isHealth = String(url).startsWith("/api/health");
  if (isHealth) {
    if (mode === "all-throws" || mode === "health-only-throws")
      throw new Error("network down");
    if (mode === "workspace-503") return json({ ok: false }, 503);
    return json({ ok: true });
  }
  if ((init?.method ?? "GET") === "POST") {
    const body = JSON.parse(init?.body ?? "{}") as {
      ops?: Record<string, { rows?: { upsert?: typeof customers } }>;
    };
    posts.push({ headers: init?.headers ?? {}, body });
    if (mode === "post-500") return json({ error: "Server Error" }, 500);
    if (mode === "workspace-throws" || mode === "all-throws")
      throw new Error("network down");
    revision++;
    const upsert = body.ops?.["choronai-customers-v1"]?.rows?.upsert ?? [];
    customers.push(...upsert);
    return json({
      initialized: true,
      backend: "laravel",
      revision,
      patch: true,
      data: { "choronai-customers-v1": customers },
      removed: {},
      full: {},
    });
  }
  if (mode === "workspace-503") return json({ error: "Server Error" }, 503);
  if (mode === "workspace-throws" || mode === "all-throws")
    throw new Error("network down");
  if (String(url).includes("since="))
    return json({
      initialized: true,
      backend: "laravel",
      revision,
      delta: true,
      data: { "choronai-customers-v1": customers },
      removed: {},
      full: {},
    });
  return json({
    initialized: true,
    backend: "laravel",
    revision,
    data: { "choronai-customers-v1": customers },
  });
};

test("connectivity is health-checked, debounced and distinguishes server errors", async (t) => {
  const sync = await import("../src/lib/sync");
  const { writeStored } = await import("../src/lib/store");

  await sync.connectWorkspace("owner", true);
  assert.equal(sync.getSyncStatus().status, "synced");

  await t.test(
    "an HTTP error is a server error, not offline, and recovers",
    async () => {
      mode = "workspace-503";
      await sync.refreshWorkspace();
      assert.equal(sync.getSyncStatus().status, "server-error");
      mode = "ok";
      await sync.refreshWorkspace();
      assert.equal(sync.getSyncStatus().status, "synced");
    },
  );

  await t.test(
    "a network failure with a healthy ping stays a server error",
    async () => {
      mode = "workspace-throws";
      await sync.refreshWorkspace();
      // /api/health still answers, so this is not shown as Offline.
      assert.equal(sync.getSyncStatus().status, "server-error");
      mode = "ok";
      await sync.refreshWorkspace();
      assert.equal(sync.getSyncStatus().status, "synced");
    },
  );

  await t.test(
    "offline requires two failed checks and resets on the first success",
    async () => {
      mode = "all-throws";
      await sync.refreshWorkspace();
      assert.equal(sync.getSyncStatus().status, "offline");
      mode = "ok";
      await sync.refreshWorkspace();
      assert.equal(sync.getSyncStatus().status, "synced");
    },
  );

  await t.test(
    "an offline browser hint confirms with a second health check",
    async () => {
      mode = "health-only-throws";
      await sync.checkConnection();
      assert.equal(sync.getSyncStatus().status, "synced");
      await sleep(1650);
      assert.equal(sync.getSyncStatus().status, "offline");
      mode = "ok";
      await sync.checkConnection();
      for (let i = 0; i < 50 && sync.getSyncStatus().status !== "synced"; i++)
        await sleep(10);
      assert.equal(sync.getSyncStatus().status, "synced");
    },
  );

  await t.test(
    "a 5xx save keeps the queue, shows a server error and retries",
    async () => {
      mode = "post-500";
      writeStored("choronai-customers-v1", customers, [
        ...customers,
        { id: "waiting", name: "Waiting" },
      ]);
      for (let i = 0; i < 50 && !posts.length; i++) await sleep(10);
      for (let i = 0; i < 50 && sync.getSyncStatus().status === "syncing"; i++)
        await sleep(10);
      assert.equal(sync.getSyncStatus().status, "server-error");
      assert.equal(sync.pendingItems().length, 1);
      mode = "ok";
      await sync.flush();
      assert.equal(sync.pendingItems().length, 0);
      assert.equal(sync.getSyncStatus().status, "synced");
      assert.equal(posts.at(-1)?.headers["X-Choronai-Offline"], "1");
    },
  );

  sync.disconnectWorkspace();
});
