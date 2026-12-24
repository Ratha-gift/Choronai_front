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

class FakeBroadcastChannel {
  static channels: FakeBroadcastChannel[] = [];
  name: string;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor(name: string) {
    this.name = name;
    FakeBroadcastChannel.channels.push(this);
  }
  unref() {}
  close() {}
  postMessage(data: unknown) {
    for (const other of FakeBroadcastChannel.channels) {
      if (other !== this && other.name === this.name)
        other.onmessage?.({ data });
    }
  }
}

const storage = new MemoryStorage();
(globalThis as unknown as { localStorage: MemoryStorage }).localStorage =
  storage;
(globalThis as unknown as { sessionStorage: MemoryStorage }).sessionStorage =
  new MemoryStorage();
(globalThis as unknown as { window: unknown }).window = globalThis;
(globalThis as unknown as { document: unknown }).document = { hidden: false };
(globalThis as unknown as { BroadcastChannel: unknown }).BroadcastChannel =
  FakeBroadcastChannel;

const LEASE_KEY = "choronai-sync-leader-v1";

test("one visible tab holds the browser refresh lease", async () => {
  const tabs = await import("../src/lib/sync-tabs");
  assert.equal(tabs.tabSyncAvailable(), true);

  // A fresh lease held by another tab keeps this tab from fetching.
  storage.setItem(
    LEASE_KEY,
    JSON.stringify({ id: "other-tab", at: Date.now() }),
  );
  assert.equal(tabs.claimTabLeader(), false);

  // Once the other tab stops renewing, this tab takes over.
  storage.setItem(
    LEASE_KEY,
    JSON.stringify({ id: "other-tab", at: Date.now() - 60_000 }),
  );
  assert.equal(tabs.claimTabLeader(), true);
  const lease = JSON.parse(storage.getItem(LEASE_KEY)!) as { id: string };
  assert.notEqual(lease.id, "other-tab");

  tabs.releaseTabLeader();
  assert.equal(storage.getItem(LEASE_KEY), null);
});
