"use client";
import { useCallback, useSyncExternalStore } from "react";
import { notify } from "./toast";
import { isSharedKey, queueChange, assertWritable } from "./sync";
import { idbAvailable, idbLoadAll, idbRemove, idbSet } from "./idb";

// Browser persistence boundary. Every collection and setting goes through
// these helpers, so the backing store (now IndexedDB, which holds hundreds of
// MB instead of localStorage's ~5 MB) is swapped in one place.
type Listener = () => void;
const cache = new Map<string, unknown>();
const listeners = new Map<string, Set<Listener>>();

// In laravel mode the server owns the data. Collections that grow with the
// shop's history stay in memory only: mirroring them into localStorage fills
// the ~5 MB quota, after which every later write (a sale included) fails.
const LARAVEL_MODE_KEY = "choronai-laravel-mode-v1";
const HISTORY_KEYS = new Set([
  "choronai-sales-v1",
  "choronai-saleReturns-v1",
  "choronai-stockReceives-v1",
  "choronai-stockIssues-v1",
  "choronai-adjustments-v1",
  "choronai-rewardLedger-v1",
  "choronai-next-price-history-v1",
]);

// Kept in memory too: a full quota can reject the flag write, and the
// session must still stop mirroring history.
let laravelMode = false;
let modeLoaded = false;

function isLaravelMode() {
  if (!modeLoaded && typeof window !== "undefined") {
    modeLoaded = true;
    try {
      laravelMode = localStorage.getItem(LARAVEL_MODE_KEY) === "1";
    } catch {
      laravelMode = false;
    }
  }
  return laravelMode;
}

/** Whether this browser last used the Laravel server; also true offline. */
export const storedLaravelMode = () => isLaravelMode();

/** Remembers which backend serves this browser, and frees old history copies. */
export function markLaravelMode(on: boolean) {
  laravelMode = on;
  modeLoaded = true;
  if (typeof window === "undefined") return;
  try {
    if (on) localStorage.setItem(LARAVEL_MODE_KEY, "1");
    else localStorage.removeItem(LARAVEL_MODE_KEY);
  } catch {
    // A full quota still lets reads work; writing the flag is not critical.
  }
  if (on) pruneLocalHistory();
}

/** Drops server-owned history and the one-off pre-migration backup. */
function pruneLocalHistory() {
  if (typeof window === "undefined" || !isLaravelMode()) return;
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i)!;
      if (HISTORY_KEYS.has(key) || key === "choronai-migration-backup") {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage blocked: nothing to prune.
  }
}

/** History stays in memory; small settings and the catalog persist. */
function persistLocally(key: string) {
  return !(isLaravelMode() && HISTORY_KEYS.has(key));
}

/** A collection that grows with the shop's history (server-owned). */
export const isHistoryKey = (key: string) => HISTORY_KEYS.has(key);

/** Current server-owned values in memory, for the persistent workspace cache. */
export function sharedSnapshot(): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of cache) if (isSharedKey(key)) out[key] = value;
  return out;
}

// Until the app has hydrated, every hook returns its seed, so the first
// browser render matches the server HTML exactly (the server cannot read
// storage). AppHosts awaits hydrateStore() (which loads IndexedDB into the
// cache) and then calls markHydrated(); stored values then replace the seeds.
let hydrated = false;
const hydrationListeners = new Set<Listener>();
export function markHydrated() {
  if (hydrated) return;
  hydrated = true;
  listeners.forEach((set) => set.forEach((listener) => listener()));
  hydrationListeners.forEach((listener) => listener());
}

// Reads from IndexedDB are asynchronous, but readStored (backing a React
// external store) must be synchronous. So every value is loaded into the cache
// once at start-up, before markHydrated() lets the hooks read it.
let loaded = false;
export async function hydrateStore() {
  if (loaded) return;
  loaded = true;
  try {
    const entries = await idbLoadAll();
    for (const [key, raw] of entries) {
      try {
        cache.set(key, JSON.parse(raw));
      } catch {
        // Unparseable leftover: ignore, the seed will be used.
      }
    }
    await migrateLegacyStorage(entries);
  } catch {
    // IndexedDB unreachable: readStored still falls back to localStorage.
  }
}

/**
 * One-time move of data left in localStorage by older versions into
 * IndexedDB, then frees the space hogs (collections, product images and the
 * outbox) from localStorage. Small keys owned by other modules (device code,
 * activity timestamps, presence) are left untouched.
 */
async function migrateLegacyStorage(idbEntries: Map<string, string>) {
  if (typeof localStorage === "undefined") return;
  // In fallback mode IndexedDB *is* localStorage, so there is nothing to move.
  if (!(await idbAvailable())) return;
  const reclaimable = (key: string) =>
    isSharedKey(key) ||
    key === "choronai-session-v1" ||
    key.startsWith("choronai-outbox-") ||
    key.startsWith("choronai-conflict-backup-") ||
    key === "choronai-migration-backup";
  const remove: string[] = [];
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)!;
    if (!key.startsWith("choronai-")) continue;
    const raw = localStorage.getItem(key)!;
    if (!idbEntries.has(key)) {
      try {
        await idbSet(key, raw);
        cache.set(key, JSON.parse(raw));
      } catch {
        // Could not copy it over: leave it in localStorage for now.
        continue;
      }
    }
    if (reclaimable(key)) remove.push(key);
  }
  for (const key of remove) localStorage.removeItem(key);
}

/** The already-parsed cached value, or undefined. Synchronous, for formatters. */
export function peekStored<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}

/** Persists one key to IndexedDB, warning once if storage is somehow full. */
let storageWarned = false;
function persistKey(key: string, value: unknown) {
  // History collections are server-owned and reloaded on connect, so in
  // Laravel mode they stay in memory only and never touch storage.
  if (!persistLocally(key)) return;
  idbSet(key, JSON.stringify(value))
    .then(() => {
      storageWarned = false;
    })
    .catch(() => {
      if (storageWarned) return;
      storageWarned = true;
      notify(
        "Browser storage is full: this change is kept in memory and could be lost on reload. Use smaller images. / ទំហំផ្ទុកពេញ៖ ការផ្លាស់ប្ដូរនេះរក្សាក្នុងអង្គចងចាំ អាចបាត់ពេល reload។ សូមប្រើរូបភាពតូចជាង។",
        "error",
      );
    });
}

/** False on the server and during the first browser render. */
export function useHydrated() {
  return useSyncExternalStore(
    (listener) => {
      hydrationListeners.add(listener);
      return () => {
        hydrationListeners.delete(listener);
      };
    },
    () => hydrated,
    () => false,
  );
}

export function readStored<T>(key: string, seed: T): T {
  if (cache.has(key)) return cache.get(key) as T;
  // With the server as source of truth, an unloaded history collection starts
  // empty; showing the demo seed would be fictitious data.
  let value =
    isLaravelMode() && HISTORY_KEYS.has(key) ? ([] as unknown as T) : seed;
  if (typeof window !== "undefined") {
    try {
      const raw = localStorage.getItem(key);
      if (raw) value = JSON.parse(raw) as T;
    } catch {
      value =
        isLaravelMode() && HISTORY_KEYS.has(key) ? ([] as unknown as T) : seed;
    }
    cache.set(key, value);
  }
  return value;
}

export function writeStored<T>(
  key: string,
  seed: T,
  next: T | ((old: T) => T),
) {
  if (isSharedKey(key)) assertWritable();
  const old = readStored(key, seed);
  const value =
    typeof next === "function" ? (next as (old: T) => T)(old) : next;
  cache.set(key, value);
  persistKey(key, value);
  listeners.get(key)?.forEach((listener) => listener());
  queueChange(key, value, old);
}

/** Apply a server snapshot without echoing it back as a new write. */
export function applyRemote(data: Record<string, unknown>) {
  pruneLocalHistory();
  for (const key of [...cache.keys()]) if (isSharedKey(key)) cache.delete(key);
  for (const [key, value] of Object.entries(data)) {
    if (!isSharedKey(key)) continue;
    cache.set(key, value);
    persistKey(key, value);
  }
  // Drop any shared collection the server no longer has (e.g. after a reset).
  void pruneStaleShared(new Set(Object.keys(data)));
  listeners.forEach((set, key) => {
    if (isSharedKey(key)) set.forEach((listener) => listener());
  });
}

async function pruneStaleShared(keep: Set<string>) {
  const entries = await idbLoadAll();
  for (const key of entries.keys())
    if (isSharedKey(key) && !keep.has(key)) await idbRemove(key);
}

/**
 * A commit answer carries only the collections that commit touched (a POS
 * sale returns ~5 of ~20), so replace just those and keep the rest.
 */
export function applyRemoteChanges(data: Record<string, unknown>) {
  for (const [key, value] of Object.entries(data)) {
    if (!isSharedKey(key)) continue;
    cache.set(key, value);
    persistKey(key, value);
  }
  listeners.forEach((set, key) => {
    if (isSharedKey(key) && key in data) set.forEach((listener) => listener());
  });
}

/**
 * A patched commit answer carries only the rows it wrote: merge them by id
 * and drop the removed ids, leaving the rest of each collection in place.
 * `full` holds collections that changed too much to patch (settings, points).
 */
export function applyRemotePatch(
  rows: Record<string, unknown>,
  removed: Record<string, unknown>,
  full: Record<string, unknown>,
) {
  const touched = new Set([
    ...Object.keys(rows),
    ...Object.keys(removed),
    ...Object.keys(full),
  ]);
  for (const key of touched) {
    if (!isSharedKey(key)) continue;
    let value: unknown = key in full ? full[key] : cache.get(key);
    if (Array.isArray(rows[key])) {
      const list = Array.isArray(value) ? [...value] : [];
      for (const row of rows[key] as { id: unknown }[]) {
        const at = list.findIndex(
          (item) => String((item as { id?: unknown })?.id) === String(row?.id),
        );
        if (at >= 0) list[at] = row;
        else list.push(row);
      }
      value = list;
    }
    if (Array.isArray(removed[key])) {
      const gone = new Set((removed[key] as unknown[]).map(String));
      value = (Array.isArray(value) ? value : []).filter(
        (row) => !gone.has(String((row as { id?: unknown })?.id)),
      );
    }
    if (value === undefined) continue;
    cache.set(key, value);
    if (!persistLocally(key)) continue;
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      notify("Browser storage is full; server data loaded in memory.", "info");
    }
  }
  listeners.forEach((set, key) => {
    if (isSharedKey(key) && touched.has(key))
      set.forEach((listener) => listener());
  });
}

function subscribe(key: string, listener: Listener) {
  const set = listeners.get(key) ?? new Set<Listener>();
  listeners.set(key, set);
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

/** `seed` must be a stable (module-level) value. */
export function useStored<T>(key: string, seed: T) {
  const value = useSyncExternalStore(
    (listener) => subscribe(key, listener),
    () => (hydrated ? readStored(key, seed) : seed),
    () => seed,
  );
  const setValue = useCallback(
    (next: T | ((old: T) => T)) => writeStored(key, seed, next),
    [key, seed],
  );
  return [value, setValue] as const;
}
