"use client";
import { makeId } from "./format";
import { useSyncExternalStore } from "react";
import { SEED } from "@/data/seed";
import {
  applyRemote,
  applyRemoteChanges,
  isHistoryKey,
  markLaravelMode,
} from "./store";
import { scrubStoredPasswords } from "./scrub";
import { notify } from "./toast";
import { idbGet, idbLoadAll, idbRemove, idbSet } from "./idb";

type Changes = Record<string, unknown>;
type Row = Record<string, unknown> & { id: unknown };
/**
 * What one commit changed in one key, so it can be replayed on newer server
 * data when another device committed first (see rebase()).
 */
type Ops =
  | { rows: { upsert: Row[]; remove: string[] } }
  | { fields: Record<string, unknown>; removed: string[] }
  | { value: unknown };
type Commit = {
  id: string;
  revision: number;
  changes: Changes;
  ops?: Record<string, Ops>;
};

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const isRows = (value: unknown): value is Row[] =>
  Array.isArray(value) &&
  value.every((row) => !!row && typeof row === "object" && "id" in row);
const isPlain = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** The rows added, changed and removed (or fields set) from base to next. */
function diff(base: unknown, next: unknown): Ops {
  if (isRows(next) && (base === undefined || isRows(base))) {
    const before = new Map((base ?? []).map((row) => [String(row.id), row]));
    const ids = new Set(next.map((row) => String(row.id)));
    return {
      rows: {
        upsert: next.filter((row) => !same(row, before.get(String(row.id)))),
        remove: [...before.keys()].filter((id) => !ids.has(id)),
      },
    };
  }
  if (isPlain(next) && (base === undefined || isPlain(base))) {
    const old = base ?? {};
    return {
      fields: Object.fromEntries(
        Object.entries(next).filter(([key, value]) => !same(value, old[key])),
      ),
      removed: Object.keys(old).filter((key) => !(key in next)),
    };
  }
  return { value: next };
}

/** Replays ops on the server's current value. */
function replay(theirs: unknown, ops: Ops): unknown {
  if ("rows" in ops) {
    const rows = (isRows(theirs) ? theirs : []).filter(
      (row) => !ops.rows.remove.includes(String(row.id)),
    );
    for (const row of ops.rows.upsert) {
      const at = rows.findIndex((item) => String(item.id) === String(row.id));
      if (at >= 0) rows[at] = row;
      else rows.push(row);
    }
    return rows;
  }
  if ("fields" in ops) {
    const merged = { ...(isPlain(theirs) ? theirs : {}), ...ops.fields };
    ops.removed.forEach((key) => delete merged[key]);
    return merged;
  }
  return ops.value;
}
/** The wire form of a commit: its patch, or the whole collections when the
 *  change has no patch (the first import and older saved outboxes).
 *  `partial` asks for only the touched collections back (see flush). */
function payload(commit: Commit) {
  if (!commit.ops) return commit;
  return {
    id: commit.id,
    revision: commit.revision,
    ops: commit.ops,
    partial: true,
  };
}
const sharedKeys = new Set([
  ...Object.keys(SEED).map((name) => `choronai-${name}-v1`),
  "choronai-next-catalog-v1",
  "choronai-next-price-history-v1",
  "choronai-system-settings-v1",
  "choronai-pos-settings-v1",
  "choronai-mobile-settings-v1",
  "choronai-permissions-v1",
  "choronai-logo-v1",
]);
export const isSharedKey = (key: string) => sharedKeys.has(key);
let revision = 0,
  username = "",
  connected = false,
  busy = false;
let queue: Commit[] = [],
  draft: Changes = {},
  // Each draft key's value before the change, to work out what changed.
  draftBase: Changes = {},
  timer: ReturnType<typeof setTimeout> | undefined;
let recoveredOutbox: { key: string; value: string } | undefined;
/** "laravel" when the shared data lives in the Laravel API (see /api/workspace). */
let backend = "";
export const usesLaravel = () => backend === "laravel";
let state = { status: "idle", pending: 0, error: "" };
const listeners = new Set<() => void>();
const emit = (status: string, error = "") => {
  state = {
    status,
    error,
    pending: queue.length + (Object.keys(draft).length ? 1 : 0),
  };
  listeners.forEach((listener) => listener());
};
export const useSyncStatus = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => state,
    () => state,
  );
function outboxKey() {
  let client = sessionStorage.getItem("choronai-client");
  if (!client) {
    client = makeId();
    sessionStorage.setItem("choronai-client", client);
  }
  return `choronai-outbox-${username}-${client}`;
}
/** History collections travel as their ops, so the saved copy drops the
 *  whole collection the in-memory commit also carries. */
function storableCommit(commit: Commit): Commit {
  if (!usesLaravel() || !commit.ops) return commit;
  const heavy = Object.keys(commit.changes).filter(isHistoryKey);
  if (!heavy.length) return commit;
  const changes = { ...commit.changes };
  heavy.forEach((key) => delete changes[key]);
  return { ...commit, changes };
}

function storableDraft(values: Changes): Changes {
  if (!usesLaravel()) return values;
  const heavy = Object.keys(values).filter(isHistoryKey);
  if (!heavy.length) return values;
  const out = { ...values };
  heavy.forEach((key) => delete out[key]);
  return out;
}

let storageWarned = false;
function persist() {
  // The outbox lives in IndexedDB (hundreds of MB) rather than localStorage
  // (~5 MB), so a long offline queue no longer fills up. Writing is async;
  // the work is already safe in memory and the commit still flushes even if
  // the write loses a race, so this never blocks or crashes a sale. History
  // collections are dropped from the saved copy: they travel as their ops.
  idbSet(
    outboxKey(),
    JSON.stringify({
      revision,
      queue: queue.map(storableCommit),
      draft: storableDraft(draft),
      draftBase: storableDraft(draftBase),
    }),
  )
    .then(() => {
      storageWarned = false;
    })
    .catch(() => {
      if (storageWarned) return;
      storageWarned = true;
      notify(
        "Browser storage is full: this sale is kept in memory and will still sync, but unsent work could be lost on reload. Remove large product images. / ទំហំផ្ទុកពេញ៖ ការលក់រក្សាក្នុងអង្គចងចាំ នៅតែ sync បាន តែការងារមិនទាន់ផ្ញើអាចបាត់ពេល reload។ សូមលុបរូបភាពផលិតផលធំៗ។",
        "error",
      );
    });
}
export function queueChange(key: string, value: unknown, old?: unknown) {
  if (!isSharedKey(key)) return;
  if (!connected) return;
  if (state.status === "conflict" || state.status === "error")
    throw new Error(
      "Resolve the synchronization error before making more changes.",
    );
  if (!(key in draft) && old !== undefined) draftBase[key] = old;
  draft[key] = value;
  persist();
  if (timer) clearTimeout(timer);
  // One synchronous business operation is one atomic server commit.
  timer = setTimeout(() => {
    seal();
    void flush();
  }, 0);
}
function seal() {
  if (!Object.keys(draft).length) return;
  // Without the value before the change a commit cannot be replayed; it
  // then needs the "Sync needs attention" choice as before.
  const keys = Object.keys(draft);
  const ops = keys.every((key) => key in draftBase)
    ? Object.fromEntries(
        keys.map((key) => [key, diff(draftBase[key], draft[key])]),
      )
    : undefined;
  queue.push({
    id: makeId(),
    revision: revision + queue.length,
    changes: draft,
    ...(ops ? { ops } : {}),
  });
  draft = {};
  draftBase = {};
  persist();
  emit("pending");
}
export async function flush() {
  if (
    busy ||
    !connected ||
    state.status === "conflict" ||
    state.status === "error"
  )
    return;
  seal();
  busy = true;
  let rebases = 0;
  try {
    while (queue.length) {
      emit("syncing");
      const commit = queue[0];
      // Delta sync: once the shared data lives in Laravel, upload only the
      // rows this commit touched (ops) instead of the whole collection — the
      // server rebuilds it from its own data — and ask (`partial`) for only
      // the touched collections back. Fall back to the full `changes` when
      // there is no ops (first import, or an outbox from before this).
      const body = usesLaravel() ? payload(commit) : commit;
      const response = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      // Server down or restarting (5xx): keep the work and retry later,
      // like being offline. Selling goes on.
      if (response.status >= 500) {
        emit(
          "offline",
          "The server is not answering. Changes are kept and sent automatically.",
        );
        return;
      }
      // Another device committed first: replay this device's changes on
      // the newer data and send again (a few times if devices keep racing).
      if (response.status === 409 && rebases < 3 && (await rebase())) {
        rebases++;
        continue;
      }
      if (!response.ok) {
        emit(
          response.status === 409 ? "conflict" : "error",
          result.error || "Sync failed",
        );
        return;
      }
      revision = result.revision;
      queue.shift();
      persist();
      // A commit answer lists only the collections that commit touched
      // (`partial`); merge those instead of replacing the whole workspace.
      if (!queue.length && !Object.keys(draft).length && result.data) {
        if (result.partial) applyRemoteChanges(result.data);
        else applyRemote(result.data);
      }
    }
    emit("synced");
    if (
      recoveredOutbox &&
      (await idbGet(recoveredOutbox.key)) === recoveredOutbox.value
    )
      await idbRemove(recoveredOutbox.key);
    recoveredOutbox = undefined;
  } catch {
    emit(
      "offline",
      "Changes are saved on this device and will retry when online.",
    );
  } finally {
    busy = false;
  }
}
export async function connectWorkspace(user: string, owner: boolean) {
  // Drop any plaintext password an older build left in localStorage before
  // the saved outbox is read (and could be sent again).
  scrubStoredPasswords();
  if (
    username &&
    username !== user &&
    (queue.length || Object.keys(draft).length)
  )
    throw new Error(
      "Sync the previous user's pending changes before switching accounts.",
    );
  username = user;
  let saved = await idbGet(outboxKey());
  if (
    !saved ||
    !(
      JSON.parse(saved).queue?.length ||
      Object.keys(JSON.parse(saved).draft ?? {}).length
    )
  ) {
    // This device's own queue is empty: look for unsent work left under
    // another client id for the same user (e.g. after a reconnect).
    const entries = await idbLoadAll();
    for (const [key, value] of entries) {
      if (
        key === outboxKey() ||
        !key.startsWith(`choronai-outbox-${username}-`)
      )
        continue;
      const candidate = JSON.parse(value);
      if (
        candidate.queue?.length ||
        Object.keys(candidate.draft ?? {}).length
      ) {
        saved = value;
        recoveredOutbox = { key, value };
        break;
      }
    }
  }
  if (saved) {
    const parsed = JSON.parse(saved);
    queue = parsed.queue ?? [];
    revision = parsed.revision ?? 0;
    draft = parsed.draft ?? {};
    draftBase = parsed.draftBase ?? {};
    seal();
  }
  let response: Response;
  try {
    response = await fetch("/api/workspace", { cache: "no-store" });
  } catch (error) {
    // A previously authenticated device may keep working offline. The server
    // validates its queued work after reconnection; this does not log in new users.
    if (!saved) throw error;
    connected = true;
    emit("offline", "Working from this device's saved data.");
    return;
  }
  // Only "not signed in" ends the session. A server error or a restart keeps
  // the user signed in and working from this device's saved data.
  if (response.status === 401 || response.status === 403)
    throw new Error("Sign in to the server to load the workspace.");
  if (!response.ok) {
    connected = true;
    emit(
      "offline",
      "The server is not answering. Working from this device's saved data.",
    );
    return;
  }
  let remote = await response.json();
  backend = String(remote.backend ?? "");
  markLaravelMode(backend === "laravel");
  if (!remote.initialized) {
    if (!owner)
      throw new Error(
        "The owner must sign in once to initialize the shared database.",
      );
    const local: Changes = {};
    for (const key of sharedKeys) {
      const value = await idbGet(key);
      if (value) local[key] = JSON.parse(value);
    }
    // Keep a separate backup of the browser data before the first migration.
    await idbSet("choronai-migration-backup", JSON.stringify(local));
    const imported = await fetch("/api/workspace", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: makeId(),
        revision: remote.revision,
        bootstrap: true,
        changes: local,
      }),
    });
    if (!imported.ok)
      throw new Error((await imported.json()).error || "Import failed");
    remote = await (
      await fetch("/api/workspace", { cache: "no-store" })
    ).json();
  }
  connected = true;
  if (queue.length) {
    emit("pending");
    await flush();
  } else {
    revision = remote.revision;
    applyRemote(remote.data);
    persist();
    emit("synced");
  }
}
/**
 * Rebuilds every queued commit on the server's current data: each commit's
 * own added / changed / removed rows (or settings fields) are applied on
 * top of what other devices saved meanwhile. Returns false when a commit
 * cannot be replayed (older outbox without ops) or the server is not there.
 */
async function rebase(): Promise<boolean> {
  if (!queue.every((commit) => commit.ops)) return false;
  let remote: { revision: number; data: Changes };
  try {
    const response = await fetch("/api/workspace", { cache: "no-store" });
    if (!response.ok) return false;
    remote = await response.json();
  } catch {
    return false;
  }
  const running: Changes = { ...remote.data };
  queue = queue.map((commit, index) => {
    const changes: Changes = {};
    for (const [key, ops] of Object.entries(commit.ops!)) {
      changes[key] = replay(running[key], ops);
      running[key] = changes[key];
    }
    // A new id: the rejected commit was not stored on the server.
    return {
      ...commit,
      id: makeId(),
      revision: remote.revision + index,
      changes,
    };
  });
  revision = remote.revision;
  persist();
  return true;
}

export async function refreshWorkspace() {
  if (!connected || busy) return;
  if (queue.length || Object.keys(draft).length) {
    await flush();
    return;
  }
  try {
    // With the revision we already have, the server answers { unchanged }
    // without sending every collection again when nothing was saved since.
    const response = await fetch(`/api/workspace?revision=${revision}`, {
      cache: "no-store",
    });
    if (response.status === 401) {
      emit("error", "Server session expired. Sign in again.");
      return;
    }
    if (!response.ok) return;
    const remote = await response.json();
    if (!remote.unchanged && remote.revision !== revision) {
      revision = remote.revision;
      applyRemote(remote.data);
      persist();
    }
    emit("synced");
  } catch {
    emit("offline");
  }
}
export function disconnectWorkspace() {
  seal();
  connected = false;
  emit("idle");
}
export async function resolveFromServer() {
  if (busy) return;
  seal();
  const response = await fetch("/api/workspace", { cache: "no-store" });
  if (!response.ok) throw new Error("Could not load server data.");
  const remote = await response.json();
  await idbSet(`choronai-conflict-backup-${Date.now()}`, JSON.stringify(queue));
  queue = [];
  revision = remote.revision;
  applyRemote(remote.data);
  persist();
  emit("synced");
}
/** Pending changes leave the browser as a file: never include credentials. */
function withoutPinFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutPinFields);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([field]) => !/password|pin/i.test(field))
        .map(([field, nested]) => [field, withoutPinFields(nested)]),
    );
  return value;
}
export function pendingBackup() {
  seal();
  return JSON.stringify(
    withoutPinFields({ username, revision, queue }),
    null,
    2,
  );
}
/** The queued (and in-progress) changes waiting to reach the server, for the
 *  Offline-data modal. Each entry lists the collection keys it touches. */
export function pendingItems(): { keys: string[] }[] {
  const items = queue.map((commit) => ({
    keys: [
      ...new Set([
        ...Object.keys(commit.changes),
        ...Object.keys(commit.ops ?? {}),
      ]),
    ],
  }));
  const draftKeys = Object.keys(draft);
  if (draftKeys.length) items.push({ keys: draftKeys });
  return items;
}
export function assertWritable() {
  if (!connected)
    throw new Error("Sign in to the server before changing shared data.");
  if (["conflict", "error"].includes(state.status))
    throw new Error(state.error || "Resolve the synchronization issue first.");
}
