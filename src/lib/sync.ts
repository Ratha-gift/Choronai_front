"use client";
import { makeId } from "./format";
import { useSyncExternalStore } from "react";
import { SEED } from "@/data/seed";
import {
  applyRemote,
  applyRemoteChanges,
  applyRemotePatch,
  isHistoryKey,
  markLaravelMode,
  sharedSnapshot,
} from "./store";
import { scrubStoredPasswords } from "./scrub";
import { notify } from "./toast";
import { loadWorkspaceCache, saveWorkspaceCache } from "./workspace-cache";
import {
  claimTabLeader,
  postTabMessage,
  releaseTabLeader,
  subscribeTabMessages,
} from "./sync-tabs";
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
  offline?: boolean;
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

/** The wire form of a commit: its patch, or the whole collections when the
 *  change has no patch (the first import and older saved outboxes).
 *  `partial` asks for only the touched collections back (see flush);
 *  `patch` asks for only the rows it wrote, to merge by id. */
function payload(commit: Commit) {
  if (!commit.ops)
    return {
      id: commit.id,
      revision: commit.revision,
      changes: commit.changes,
    };
  return {
    id: commit.id,
    revision: commit.revision,
    ops: commit.ops,
    partial: true,
    patch: true,
  };
}
const sharedKeys = new Set([
  ...Object.keys(SEED).map((name) => `choronai-${name}-v1`),
  "choronai-next-catalog-v1",
  "choronai-next-price-history-v1",
  "choronai-system-settings-v1",
  "choronai-pos-settings-v1",
  "choronai-scale-settings-v1",
  "choronai-mobile-settings-v1",
  "choronai-permissions-v1",
  "choronai-logo-v1",
]);
export const isSharedKey = (key: string) => sharedKeys.has(key);
let revision = 0,
  // The last server revision whose rows are merged into the local cache. A
  // commit answer ignored because more work was queued leaves this behind, so
  // the next delta poll still fetches what that commit changed.
  appliedRevision = 0,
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
let workspaceScope = "";
let cacheTimer: ReturnType<typeof setTimeout> | undefined;
let lastCacheSaveAt = 0;
let cacheWriteInFlight = false;
const CACHE_SAVE_INTERVAL = 15_000;
// Reconnect refreshes from many branches are spread over this window instead
// of hitting the server in the same second.
const RECONNECT_SPREAD = 15_000;
const RECONNECTING = "Reconnecting to the server. No need to refresh the page.";
const HEALTH_TIMEOUT = 6_000;
const WORKSPACE_TIMEOUT = 30_000;
// Two consecutive failed checks (a request plus a health probe) are required
// before the UI shows Offline; a false positive from the OS stays Online.
const OFFLINE_AFTER = 2;
const RETRY_BASE = 5_000;
const RETRY_MAX = 60_000;
let failures = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryDelay = RETRY_BASE;
let healthTimer: ReturnType<typeof setTimeout> | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
let tabChannelBound = false;
let syncing = false;
let refreshing = false;
let workspaceReady = false;
const readyListeners = new Set<() => void>();
const setReady = (value: boolean) => {
  if (workspaceReady === value) return;
  workspaceReady = value;
  readyListeners.forEach((listener) => listener());
};
export const useWorkspaceReady = () =>
  useSyncExternalStore(
    (listener) => {
      readyListeners.add(listener);
      return () => {
        readyListeners.delete(listener);
      };
    },
    () => workspaceReady,
    () => false,
  );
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
export const getSyncStatus = () => ({ ...state });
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
function isOfflineNow() {
  return state.status === "offline" || state.status === "server-error";
}
async function timedFetch(
  input: string,
  init: RequestInit = {},
  timeout = WORKSPACE_TIMEOUT,
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("Request timed out"));
    }, timeout);
    timer.unref?.();
  });
  try {
    return await Promise.race([
      fetch(input, { ...init, signal: controller.signal }),
      timeoutPromise,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
type HealthResult = "ok" | "error" | "unreachable";
/** Asks the lightweight server route; a network throw means no connection. */
async function probeHealth(): Promise<HealthResult> {
  try {
    const response = await timedFetch(
      "/api/health",
      { cache: "no-store" },
      HEALTH_TIMEOUT,
    );
    if (!response.ok) return "error";
    const body = (await response.json().catch(() => null)) as {
      ok?: unknown;
    } | null;
    return body?.ok === true ? "ok" : "error";
  } catch {
    return "unreachable";
  }
}
function logSyncFailure(where: string, detail: unknown) {
  console.warn(`[sync] ${where}`, detail);
}
function markReachable() {
  failures = 0;
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = undefined;
  }
  retryDelay = RETRY_BASE;
}
function scheduleQueuedRetry() {
  if (!connected || retryTimer) return;
  if (state.status === "conflict" || state.status === "error") return;
  if (!queue.length && !Object.keys(draft).length) return;
  const delay = retryDelay;
  retryDelay = Math.min(RETRY_MAX, retryDelay * 2);
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (!connected) return;
    if (queue.length || Object.keys(draft).length) void flush();
  }, delay);
  retryTimer.unref?.();
}
/**
 * A request failed without an HTTP answer (network error or timeout). Probe
 * health before calling it Offline: one failed request is not enough.
 */
async function failTransport(
  offlineMessage: string,
  serverMessage: string,
): Promise<"offline" | "server-error"> {
  failures++;
  const health = await probeHealth();
  if (health !== "unreachable") {
    failures = 0;
    emit("server-error", serverMessage);
    return "server-error";
  }
  failures++;
  if (failures >= OFFLINE_AFTER) {
    emit("offline", offlineMessage);
    return "offline";
  }
  emit("server-error", serverMessage);
  return "server-error";
}
/**
 * Browser online/offline hints and recovery checks. Offline is only shown
 * after consecutive unreachable health probes; the first healthy answer
 * reconnects and clears the notice automatically.
 */
export async function checkConnection() {
  if (!connected) return;
  const health = await probeHealth();
  if (health === "error") {
    failures = 0;
    emit(
      "server-error",
      "The server returned an error. Changes are kept and retried automatically.",
    );
    scheduleQueuedRetry();
    return;
  }
  if (health === "unreachable") {
    failures++;
    if (failures >= OFFLINE_AFTER) {
      emit(
        "offline",
        "No internet. Changes are saved on this device and will retry when online.",
      );
      return;
    }
    if (!healthTimer) {
      healthTimer = setTimeout(() => {
        healthTimer = undefined;
        void checkConnection();
      }, 1500);
      healthTimer.unref?.();
    }
    return;
  }
  markReachable();
  if (healthTimer) {
    clearTimeout(healthTimer);
    healthTimer = undefined;
  }
  if (state.status === "conflict" || state.status === "error") return;
  if (queue.length || Object.keys(draft).length) {
    void flush();
    return;
  }
  if (busy) return;
  if (
    state.status === "offline" ||
    state.status === "server-error" ||
    state.status === "reconnecting"
  ) {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    emit("reconnecting", RECONNECTING);
    void refreshWorkspace();
  } else if (state.status === "synced") {
    pollWorkspace(false);
  }
}
function markOfflineQueue() {
  let changed = false;
  queue = queue.map((commit) => {
    if (commit.offline) return commit;
    changed = true;
    return { ...commit, offline: true };
  });
  if (changed) persist();
}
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
      appliedRevision,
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
function scheduleCacheSave() {
  if (!connected || !usesLaravel() || !username) return;
  const wait = lastCacheSaveAt
    ? Math.max(0, CACHE_SAVE_INTERVAL - (Date.now() - lastCacheSaveAt))
    : 0;
  if (wait === 0) {
    void saveCacheNow();
    return;
  }
  if (cacheTimer) return;
  cacheTimer = setTimeout(() => {
    cacheTimer = undefined;
    void saveCacheNow();
  }, wait);
  cacheTimer.unref?.();
}

async function saveCacheNow() {
  if (!connected || !usesLaravel() || !username) return;
  if (queue.length || Object.keys(draft).length) return;
  if (state.status === "error" || state.status === "conflict") return;
  if (cacheWriteInFlight) return;
  cacheWriteInFlight = true;
  lastCacheSaveAt = Date.now();
  try {
    await saveWorkspaceCache(
      username,
      appliedRevision,
      workspaceScope,
      sharedSnapshot(),
    );
  } catch {
    // The cache is best-effort; the server still has the source of truth.
  } finally {
    cacheWriteInFlight = false;
  }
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
    ...(isOfflineNow() ? { offline: true } : {}),
  });
  draft = {};
  draftBase = {};
  persist();
  emit("pending");
}
type Answer = {
  patch?: boolean;
  delta?: boolean;
  partial?: boolean;
  data?: Record<string, unknown>;
  removed?: Record<string, unknown>;
  full?: Record<string, unknown>;
};
type RemoteAnswer = Answer & {
  backend?: string;
  initialized?: boolean;
  revision?: number;
  scope?: string;
  unchanged?: boolean;
  reset?: boolean;
  more?: boolean;
};
function applyAnswer(answer: Answer) {
  if (answer.patch || answer.delta)
    applyRemotePatch(
      answer.data ?? {},
      answer.removed ?? {},
      answer.full ?? {},
    );
  else if (answer.partial) applyRemoteChanges(answer.data ?? {});
  else applyRemote(answer.data ?? {});
}
/** Loads every change after the revision the cache actually holds. */
async function catchUp(): Promise<boolean> {
  // The server answers a long gap in bounded batches (`more: true`); keep
  // fetching from the revision each batch reached before reporting success.
  for (let batch = 0; batch < 1000; batch++) {
    const since = appliedRevision;
    const query = usesLaravel() ? `?since=${since}` : `?revision=${since}`;
    let response: Response;
    try {
      response = await timedFetch(`/api/workspace${query}`, {
        cache: "no-store",
      });
    } catch (error) {
      logSyncFailure("catch-up request failed", error);
      await failTransport(
        "No internet. Changes are saved on this device and will retry automatically.",
        "The connection was interrupted. Loading the other changes will retry automatically.",
      );
      return false;
    }
    if (response.status === 401) {
      emit("error", "Server session expired. Sign in again.");
      return false;
    }
    if (!response.ok) {
      failures = 0;
      logSyncFailure(`catch-up returned ${response.status}`, response.status);
      emit(
        "server-error",
        response.status === 429
          ? "The server is busy (429). Loading the other changes will retry automatically."
          : `The server returned an error (${response.status}). Loading the other changes will retry automatically.`,
      );
      return false;
    }
    markReachable();
    let remote: RemoteAnswer;
    try {
      remote = (await readWorkspaceJson(response)) as RemoteAnswer;
    } catch {
      failures = 0;
      emit(
        "server-error",
        "The server sent an invalid response. Loading the other changes will retry automatically.",
      );
      return false;
    }
    if (typeof remote.revision !== "number") {
      failures = 0;
      emit(
        "server-error",
        "The server sent an invalid response. Loading the other changes will retry automatically.",
      );
      return false;
    }
    // New local work arrived while waiting: leave the gap for the next catchUp
    // instead of overwriting that pending work with the server rows.
    if (queue.length || Object.keys(draft).length) return true;
    if (!remote.unchanged) applyAnswer(remote);
    revision = remote.revision;
    appliedRevision = remote.revision;
    if (typeof remote.scope === "string" && remote.scope)
      workspaceScope = remote.scope;
    persist();
    postTabMessage({
      type: "workspace-answer",
      user: username,
      since,
      remote,
    });
    const current = Math.max(remote.revision, workspaceCurrent(response));
    if (!remote.more && current <= appliedRevision) {
      scheduleCacheSave();
      return true;
    }
  }
  scheduleCacheSave();
  return true;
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
  let stopped = false;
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
      const response = await timedFetch("/api/workspace", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(commit.offline ? { "X-Choronai-Offline": "1" } : {}),
        },
        body: JSON.stringify(body),
      });
      const result = await response.json().catch(() => ({}));
      // Server down, busy or restarting: keep the work and retry later with
      // backoff. This is a server/API error, not a missing internet link.
      const retryable =
        response.status === 408 ||
        response.status === 425 ||
        response.status === 429 ||
        response.status >= 500;
      if (retryable) {
        stopped = true;
        markOfflineQueue();
        failures = 0;
        logSyncFailure(
          `POST /api/workspace returned ${response.status}`,
          result.error || response.status,
        );
        emit(
          "server-error",
          response.status === 429
            ? "The server is busy. Changes are kept and retried automatically."
            : `The server returned an error (${response.status}). Changes are kept and retried automatically.`,
        );
        scheduleQueuedRetry();
        return;
      }
      // Another device committed first: replay this device's changes on
      // the newer data and send again (a few times if devices keep racing).
      // A 409 refusing the change itself (e.g. an immutable document) must
      // not be retried as if the revision were stale.
      const staleRevision =
        !result.error ||
        result.error === "conflict" ||
        /another device changed the data|\bconflict\b/i.test(
          String(result.error),
        );
      if (
        response.status === 409 &&
        staleRevision &&
        rebases < 3 &&
        (await rebase())
      ) {
        rebases++;
        continue;
      }
      if (!response.ok) {
        stopped = true;
        logSyncFailure(
          `POST /api/workspace refused (${response.status})`,
          result.error || "Sync failed",
        );
        emit(
          response.status === 409 ? "conflict" : "error",
          result.error || "Sync failed",
        );
        return;
      }
      markReachable();
      revision = result.revision;
      queue.shift();
      persist();
      // A commit answer lists only what that commit touched: patched rows to
      // merge by id, whole collections for what a sale moves.
      if (
        !queue.length &&
        !Object.keys(draft).length &&
        (result.data || result.full || result.removed)
      ) {
        applyAnswer(result);
        // A row patch only covers this commit, so it fully brings the cache
        // up to date when it follows the revision we already hold. After a
        // gap the delta below fills the rest.
        if (result.patch || result.partial) {
          if (appliedRevision + 1 === result.revision)
            appliedRevision = result.revision;
        } else appliedRevision = result.revision;
        persist();
      }
    }
    if (
      appliedRevision !== revision &&
      !queue.length &&
      !Object.keys(draft).length
    ) {
      if (!(await catchUp())) {
        stopped = true;
        if (!["error", "offline", "server-error"].includes(state.status))
          emit(
            "offline",
            "Changes were saved; loading the other changes will retry.",
          );
        return;
      }
    }
    emit("synced");
    scheduleCacheSave();
    if (
      recoveredOutbox &&
      (await idbGet(recoveredOutbox.key)) === recoveredOutbox.value
    )
      await idbRemove(recoveredOutbox.key);
    recoveredOutbox = undefined;
  } catch (error) {
    stopped = true;
    markOfflineQueue();
    logSyncFailure("POST /api/workspace failed", error);
    await failTransport(
      "No internet. Changes are saved on this device and will retry automatically.",
      "The connection was interrupted. Changes are saved on this device and will retry automatically.",
    );
    scheduleQueuedRetry();
  } finally {
    busy = false;
    // A change sealed while catchUp was waiting called flush() too early and
    // was turned away by busy: send it now instead of leaving it in the queue.
    if (!stopped && queue.length && connected) void flush();
  }
}
/** Puts the queued saves back on top of a restored server snapshot. */
function replayPending() {
  if (!queue.length && !Object.keys(draft).length) return;
  const current = sharedSnapshot();
  const next: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => {
    next[key] = value;
  };
  const applyOps = (key: string, ops: Ops) => {
    const value = key in next ? next[key] : current[key];
    if ("rows" in ops) {
      const rows = Array.isArray(value) ? [...(value as Row[])] : [];
      const remove = new Set((ops.rows.remove ?? []).map(String));
      const kept = remove.size
        ? rows.filter((row) => !remove.has(String(row.id)))
        : rows;
      for (const row of ops.rows.upsert ?? []) {
        const at = kept.findIndex((item) => String(item.id) === String(row.id));
        if (at >= 0) kept[at] = row;
        else kept.push(row);
      }
      set(key, kept);
    } else if ("fields" in ops) {
      const merged = { ...(isPlain(value) ? value : {}) };
      for (const [field, fieldValue] of Object.entries(ops.fields ?? {}))
        merged[field] = fieldValue;
      for (const field of ops.removed ?? []) delete merged[field];
      set(key, merged);
    } else if ("value" in ops) set(key, ops.value);
  };
  for (const commit of queue) {
    if (commit.ops)
      for (const [key, ops] of Object.entries(commit.ops)) applyOps(key, ops);
    else
      for (const [key, value] of Object.entries(commit.changes))
        set(key, value);
  }
  for (const [key, value] of Object.entries(draft)) set(key, value);
  applyRemoteChanges(next);
}

export async function connectWorkspace(user: string, owner: boolean) {
  setReady(false);
  syncing = true;
  try {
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
  if (username && username !== user) {
    revision = 0;
    appliedRevision = 0;
    workspaceScope = "";
    backend = "";
    if (cacheTimer) clearTimeout(cacheTimer);
    cacheTimer = undefined;
    lastCacheSaveAt = 0;
  }
  username = user;
  if (!tabChannelBound) {
    tabChannelBound = true;
    subscribeTabMessages((message) => {
      if (message.type === "workspace-answer")
        receiveSharedAnswer(message.user, message.since, message.remote);
    });
  }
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
    appliedRevision =
      typeof parsed.appliedRevision === "number"
        ? parsed.appliedRevision
        : revision;
    draft = parsed.draft ?? {};
    draftBase = parsed.draftBase ?? {};
    seal();
  }
  const hasPending = () => queue.length > 0 || Object.keys(draft).length > 0;
  // Restore the last synced snapshot even with pending work, then replay the
  // pending changes on top: a reload keeps the history, stock and names the
  // cashier was working with instead of falling back to empty collections.
  let cached = null;
  try {
    cached = await loadWorkspaceCache(username);
  } catch {
    cached = null;
  }
  if (cached) {
    backend = "laravel";
    markLaravelMode(true);
    workspaceScope = cached.scope ?? "";
    if (hasPending()) {
      // The saved server snapshot is the base for catch-up; queued commits
      // keep their own revision numbers until the server answers.
      revision = Math.max(revision, cached.revision);
      appliedRevision = cached.revision;
    } else {
      revision = cached.revision;
      appliedRevision = cached.revision;
    }
    applyRemote(cached.data);
    replayPending();
    lastCacheSaveAt = Date.now();
  }
  // Sale rows gained `online` (Online Orders sale vs POS sale). A cache saved
  // before that cannot be fixed by deltas - its old sales would still look
  // like POS sales - so replace it with a fresh snapshot once.
  const refreshSnapshot = !!cached && cachedSalesMissOnline(cached.data);
  let response: Response;
  try {
    // With a saved snapshot, only rows changed after its revision travel.
    // Without one, "no-cache" still lets the browser reuse a private snapshot
    // when the server's revision/scope ETag matches (304).
    response = await timedFetch(
      cached && !refreshSnapshot
        ? `/api/workspace?since=${cached.revision}`
        : "/api/workspace?stale=1",
      { cache: cached && !refreshSnapshot ? "no-store" : "no-cache" },
    );
  } catch (error) {
    // A previously authenticated device may keep working offline. The server
    // validates its queued work after reconnection; this does not log in new users.
    if (!saved && !cached) {
      failures = 0;
      throw error;
    }
    connected = true;
    if (cached || hasPending()) persist();
    logSyncFailure("initial workspace request failed", error);
    await failTransport(
      "Working from this device's saved data.",
      "The server is having a problem. Working from this device's saved data.",
    );
    return;
  }
  // Only "not signed in" ends the session. A server error or a restart keeps
  // the user signed in and working from this device's saved data.
  if (response.status === 401 || response.status === 403)
    throw new Error("Sign in to the server to load the workspace.");
  if (!response.ok) {
    connected = true;
    if (cached || hasPending()) persist();
    failures = 0;
    logSyncFailure(
      `initial workspace returned ${response.status}`,
      response.status,
    );
    emit(
      "server-error",
      `The server returned an error (${response.status}). Working from this device's saved data.`,
    );
    return;
  }
  markReachable();
  let remote = await readWorkspaceJson(response);
  const currentHeader = workspaceCurrent(response);
  let restored = !!cached;
  backend = String(remote.backend ?? backend ?? "");
  markLaravelMode(backend === "laravel");
  if (!remote.initialized) {
    restored = false;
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
    const imported = await timedFetch("/api/workspace", {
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
      await timedFetch("/api/workspace", { cache: "no-store" })
    ).json();
  }
  let continueFailed = false;
  let continuedCurrent = 0;
  const continueSince = async (since: number): Promise<RemoteAnswer | null> => {
    let response: Response;
    try {
      response = await timedFetch(`/api/workspace?since=${since}`, {
        cache: "no-store",
      });
    } catch (error) {
      logSyncFailure(`catch-up since ${since} failed`, error);
      await failTransport(
        "Working from this device's saved data.",
        "The connection was interrupted. Working from this device's saved data.",
      );
      return null;
    }
    if (response.status === 401 || response.status === 403)
      throw new Error("Sign in to the server to load the workspace.");
    if (!response.ok) {
      failures = 0;
      logSyncFailure(`catch-up since ${since} returned`, response.status);
      emit(
        "server-error",
        `The server returned an error (${response.status}). Working from this device's saved data.`,
      );
      return null;
    }
    markReachable();
    continuedCurrent = Math.max(continuedCurrent, workspaceCurrent(response));
    let answer: RemoteAnswer | null = null;
    try {
      answer = await readWorkspaceJson(response);
    } catch {
      answer = null;
    }
    if (answer && typeof answer.revision === "number") return answer;
    failures = 0;
    emit(
      "server-error",
      "The server sent an invalid response. Working from this device's saved data.",
    );
    return null;
  };
  connected = true;
  if (hasPending()) {
    if (typeof remote.revision === "number") {
      if (restored) {
        if (!remote.unchanged) applyAnswer(remote);
        if (typeof remote.scope === "string" && remote.scope)
          workspaceScope = remote.scope;
        let answer = remote;
        for (
          let batch = 0;
          answer.more && typeof answer.revision === "number" && batch < 1000;
          batch++
        ) {
          const next = await continueSince(answer.revision);
          if (!next) {
            continueFailed = true;
            break;
          }
          if (!next.unchanged) applyAnswer(next);
          if (typeof next.scope === "string" && next.scope)
            workspaceScope = next.scope;
          answer = next;
        }
        revision = answer.revision ?? remote.revision;
        appliedRevision = revision;
      } else {
        if (typeof remote.scope === "string") workspaceScope = remote.scope;
        applyRemote(remote.data ?? {});
        revision = remote.revision;
        appliedRevision = remote.revision;
      }
    }
    replayPending();
    persist();
    emit("pending");
    await flush();
    return;
  }
  if (restored) {
    if (typeof remote.revision === "number") {
      if (!remote.unchanged) applyAnswer(remote);
      revision = remote.revision;
      appliedRevision = remote.revision;
      if (typeof remote.scope === "string" && remote.scope)
        workspaceScope = remote.scope;
      let answer = remote;
      for (
        let batch = 0;
        answer.more && typeof answer.revision === "number" && batch < 1000;
        batch++
      ) {
        const next = await continueSince(answer.revision);
        if (!next) {
          continueFailed = true;
          break;
        }
        if (!next.unchanged) applyAnswer(next);
        if (typeof next.revision === "number") {
          revision = next.revision;
          appliedRevision = next.revision;
        }
        if (typeof next.scope === "string" && next.scope)
          workspaceScope = next.scope;
        answer = next;
      }
      if (!continueFailed) {
        const current = Math.max(
          appliedRevision,
          currentHeader,
          continuedCurrent,
        );
        if (current > appliedRevision && !(await catchUp())) {
          persist();
          return;
        }
      }
    }
  } else {
    if (typeof remote.scope === "string") workspaceScope = remote.scope;
    revision = remote.revision ?? 0;
    applyRemote(remote.data ?? {});
    appliedRevision = revision;
    // The initial full snapshot is pre-rendered and may be a few revisions
    // behind: replay the change log right away instead of making the server
    // decode, merge and re-encode the whole workspace for every login.
    const current = Math.max(
      typeof remote.revision === "number" ? remote.revision : 0,
      Number.isFinite(currentHeader) ? currentHeader : 0,
    );
    if (current > appliedRevision) {
      if (!(await catchUp())) {
        persist();
        return;
      }
    }
  }
  if (continueFailed) {
    persist();
    return;
  }
  persist();
  emit("synced");
  if (!restored || !remote.unchanged) scheduleCacheSave();
  } finally {
    syncing = false;
    setReady(true);
  }
}
function workspaceCurrent(response: Response): number {
  const value = Number(response.headers?.get?.("x-workspace-current") ?? 0);
  return Number.isFinite(value) ? value : 0;
}
/** True when a cached snapshot holds sale rows from before the `online` flag. */
function cachedSalesMissOnline(data: Record<string, unknown>): boolean {
  const sales = data["choronai-sales-v1"];
  return (
    Array.isArray(sales) &&
    sales.some(
      (row) =>
        !!row &&
        typeof row === "object" &&
        "id" in row &&
        !("online" in row),
    )
  );
}
/** Unpacks a workspace snapshot even if a proxy compressed it a second time. */
async function readWorkspaceJson(response: Response): Promise<RemoteAnswer> {
  if (typeof response.arrayBuffer !== "function") return response.json();
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot unpack the workspace snapshot.");
  }
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}

/**
 * Retries queued commits on the server's current revision after a conflict.
 * The commits travel as their own row patches, so only the revision number
 * is needed here — fetching the workspace again made every 409 heavy.
 * Returns false when a commit cannot be replayed (older outbox without ops)
 * or the server is not there.
 */
async function rebase(): Promise<boolean> {
  if (!queue.every((commit) => commit.ops)) return false;
  let remote: { revision: number };
  try {
    const response = await timedFetch("/api/workspace?meta=1", {
      cache: "no-store",
    });
    if (!response.ok) return false;
    remote = await response.json();
  } catch {
    return false;
  }
  queue = queue.map((commit, index) => ({
    ...commit,
    // A new id: the rejected commit was not stored on the server.
    id: makeId(),
    revision: remote.revision + index,
  }));
  revision = remote.revision;
  persist();
  return true;
}

export async function refreshWorkspace() {
  if (!connected || busy || syncing || refreshing) return;
  if (queue.length || Object.keys(draft).length) {
    await flush();
    return;
  }
  refreshing = true;
  try {
    // Ask only for what was saved after this tab's revision: the Laravel
    // change log answers with those rows, not every collection. A long gap
    // arrives in batches (`more`), so keep going from the revision each batch
    // reached. The local file backend has no log and keeps its revision poll.
    for (let batch = 0; batch < 1000; batch++) {
      const since = appliedRevision;
      const query = usesLaravel() ? `?since=${since}` : `?revision=${since}`;
      const response = await timedFetch(`/api/workspace${query}`, {
        cache: "no-store",
      });
      if (response.status === 401) {
        emit("error", "Server session expired. Sign in again.");
        return;
      }
      if (!response.ok) {
        failures = 0;
        logSyncFailure(
          `GET /api/workspace returned ${response.status}`,
          response.status,
        );
        emit(
          "server-error",
          response.status === 429
            ? "The server is busy (429). Retrying automatically."
            : `The server returned an error (${response.status}). Retrying automatically.`,
        );
        return;
      }
      markReachable();
      let remote: RemoteAnswer;
      try {
        remote = (await readWorkspaceJson(response)) as RemoteAnswer;
      } catch {
        failures = 0;
        emit(
          "server-error",
          "The server sent an invalid response. Retrying automatically.",
        );
        return;
      }
      if (typeof remote.revision !== "number") {
        failures = 0;
        emit(
          "server-error",
          "The server sent an invalid response. Retrying automatically.",
        );
        return;
      }
      const changed = !remote.unchanged;
      if (changed) applyAnswer(remote);
      revision = remote.revision;
      appliedRevision = remote.revision;
      if (typeof remote.scope === "string" && remote.scope)
        workspaceScope = remote.scope;
      persist();
      if (changed) scheduleCacheSave();
      postTabMessage({
        type: "workspace-answer",
        user: username,
        since,
        remote,
      });
      const current = Math.max(remote.revision, workspaceCurrent(response));
      if (!remote.more && current <= appliedRevision) break;
      if (busy || queue.length || Object.keys(draft).length) break;
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = undefined;
    }
    emit("synced");
  } catch (error) {
    logSyncFailure("GET /api/workspace failed", error);
    await failTransport(
      "No internet. Changes are saved on this device and will retry automatically.",
      "The connection was interrupted. Retrying automatically.",
    );
  } finally {
    refreshing = false;
  }
}

/** A shared answer that starts from another revision: this tab catches up. */
function scheduleSharedCatchUp() {
  if (typeof document !== "undefined" && document.hidden) return;
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(
    () => {
      reconnectTimer = undefined;
      if (connected && !busy && !queue.length && !Object.keys(draft).length)
        void refreshWorkspace();
    },
    400 + Math.floor(Math.random() * 900),
  );
}

/**
 * Applies the answer another tab in this browser fetched, when it follows the
 * revision this tab already holds. Anything else falls back to this tab's own
 * fetch so no change is skipped.
 */
function receiveSharedAnswer(
  user: string,
  since: number,
  remote: RemoteAnswer,
) {
  if (!connected || busy || user !== username) return;
  if (queue.length || Object.keys(draft).length) return;
  if (!remote || typeof remote !== "object") return;
  if (typeof remote.revision !== "number") return;
  if (remote.revision < appliedRevision) return;
  const absolute =
    !!remote.reset ||
    (!remote.delta &&
      !remote.patch &&
      !remote.partial &&
      !remote.unchanged &&
      !!remote.data);
  if (!absolute && since !== appliedRevision) {
    scheduleSharedCatchUp();
    return;
  }
  if (!remote.unchanged) applyAnswer(remote);
  revision = remote.revision;
  appliedRevision = remote.revision;
  if (typeof remote.scope === "string" && remote.scope)
    workspaceScope = remote.scope;
  if (!remote.unchanged) persist();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = undefined;
  }
  markReachable();
  emit("synced");
}

/**
 * Called by the 15 s poll and when the connection returns.
 * One visible tab per browser talks to the server and shares the answer; the
 * others apply it from the browser channel. A reconnect spreads the leader's
 * request over a few seconds so many branches do not arrive together, while
 * queued sales still leave immediately.
 */
export function pollWorkspace(reconnect = false) {
  if (!connected || busy || syncing || refreshing) return;
  if (queue.length || Object.keys(draft).length) {
    void flush();
    return;
  }
  if (state.status === "conflict" || state.status === "error") return;
  if (!reconnect) {
    if (!claimTabLeader()) return;
    void refreshWorkspace();
    return;
  }
  if (reconnectTimer) return;
  emit("reconnecting", RECONNECTING);
  if (claimTabLeader()) {
    const delay = Math.floor(Math.random() * (RECONNECT_SPREAD + 1));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = undefined;
      void refreshWorkspace();
    }, delay);
    return;
  }
  // The leader tab answers first; if it never does, fetch directly.
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    if (state.status === "reconnecting") void refreshWorkspace();
  }, RECONNECT_SPREAD + 6000);
}
export function disconnectWorkspace() {
  seal();
  connected = false;
  setReady(false);
  if (cacheTimer) clearTimeout(cacheTimer);
  cacheTimer = undefined;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = undefined;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = undefined;
  if (healthTimer) clearTimeout(healthTimer);
  healthTimer = undefined;
  failures = 0;
  retryDelay = RETRY_BASE;
  releaseTabLeader();
  emit("idle");
}
export async function resolveFromServer() {
  if (busy) return;
  seal();
  let response: Response;
  try {
    response = await timedFetch("/api/workspace", { cache: "no-store" });
  } catch (error) {
    logSyncFailure("resolve from server failed", error);
    await failTransport(
      "No internet. Retry when the connection returns.",
      "The connection was interrupted. Retry in a moment.",
    );
    throw new Error("Could not load server data.");
  }
  if (!response.ok) {
    failures = 0;
    emit(
      "server-error",
      `The server returned an error (${response.status}). Retry in a moment.`,
    );
    throw new Error("Could not load server data.");
  }
  markReachable();
  const remote = await response.json();
  await idbSet(`choronai-conflict-backup-${Date.now()}`, JSON.stringify(queue));
  queue = [];
  revision = remote.revision;
  applyRemote(remote.data);
  appliedRevision = revision;
  persist();
  emit("synced");
  scheduleCacheSave();
}
/**
 * Drops the refused commit at the head of the queue after keeping a copy in
 * this browser, then continues with the remaining queued work.
 */
export async function skipFailedCommit() {
  if (busy || !["conflict", "error"].includes(state.status) || !queue.length)
    return false;
  const [failed, ...rest] = queue;
  try {
    localStorage.setItem(
      `choronai-skipped-${Date.now()}`,
      JSON.stringify({
        username,
        skippedAt: new Date().toISOString(),
        commit: withoutPinFields(failed),
      }),
    );
  } catch {
    // Best effort: the refused change still leaves the queue.
  }
  queue = rest;
  persist();
  emit("pending");
  if (queue.length) await flush();
  else await refreshWorkspace();
  return true;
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
