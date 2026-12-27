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
session.setItem("choronai-client", "client-skip");

const response = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});

const commit = (id: string, revision: number, name: string) => ({
  id,
  revision,
  changes: {
    "choronai-customers-v1": [{ id: `row-${id}`, name }],
  },
  ops: {
    "choronai-customers-v1": {
      rows: { upsert: [{ id: `row-${id}`, name }], remove: [] },
    },
  },
});
storage.setItem(
  "choronai-outbox-owner-client-skip",
  JSON.stringify({
    revision: 1,
    appliedRevision: 1,
    queue: [commit("refused", 1, "Refused"), commit("next", 2, "Next")],
    draft: {},
    draftBase: {},
  }),
);

const sent: string[] = [];
let revision = 1;
(globalThis as unknown as { fetch: unknown }).fetch = async (
  _url: string,
  init?: { method?: string; body?: string },
) => {
  if (init?.method === "POST") {
    const body = JSON.parse(init.body ?? "{}");
    sent.push(body.id);
    if (body.id === "refused")
      return response(
        { error: "Only pending adjustments and issues can be edited." },
        409,
      );
    revision = Math.max(revision + 1, body.revision + 1);
    return response({
      initialized: true,
      backend: "laravel",
      revision,
      patch: true,
      data: { "choronai-customers-v1": [{ id: "row-next", name: "Next" }] },
      removed: {},
      full: {},
    });
  }
  return response({
    initialized: true,
    backend: "laravel",
    revision,
    data: { "choronai-customers-v1": [] },
  });
};

test("skipping a refused change continues with the rest and keeps a copy", async () => {
  const sync = await import("../src/lib/sync");

  await sync.connectWorkspace("owner", true);
  assert.deepEqual(sent, ["refused"]);
  assert.equal(sync.pendingItems().length, 2);

  assert.equal(await sync.skipFailedCommit(), true);
  assert.deepEqual(sent, ["refused", "next"]);
  assert.equal(sync.pendingItems().length, 0);

  const skippedKey = [...Array(storage.length)]
    .map((_, index) => storage.key(index)!)
    .find((key) => key.startsWith("choronai-skipped-"));
  assert.ok(skippedKey, "the skipped change is kept in this browser");
  const skipped = JSON.parse(storage.getItem(skippedKey)!);
  assert.equal(skipped.commit.id, "refused");
  assert.equal(skipped.commit.ops["choronai-customers-v1"].rows.upsert[0].name, "Refused");
});
