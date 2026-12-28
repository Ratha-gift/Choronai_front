"use client";
/**
 * A durable key → JSON-string store backed by IndexedDB, which holds hundreds
 * of megabytes instead of localStorage's ~5 MB. Values are kept as JSON
 * strings, exactly like localStorage, so callers parse them the same way and
 * the two back ends are interchangeable.
 *
 * When IndexedDB is missing or refuses to open (some private-mode browsers),
 * every call transparently falls back to localStorage, so behaviour never
 * regresses — it only gains room where IndexedDB is available.
 */
const DB_NAME = "choronai";
const STORE = "kv";
let dbPromise: Promise<IDBDatabase | null> | undefined;

function openDb(): Promise<IDBDatabase | null> {
  return (dbPromise ??= new Promise((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(DB_NAME, 1);
    } catch {
      return resolve(null);
    }
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  }));
}

/** True when IndexedDB is usable; false when the localStorage fallback is in use. */
export async function idbAvailable(): Promise<boolean> {
  return (await openDb()) !== null;
}

export async function idbGet(key: string): Promise<string | null> {
  const db = await openDb();
  if (!db) return localStorage.getItem(key);
  return new Promise((resolve) => {
    const request = db
      .transaction(STORE, "readonly")
      .objectStore(STORE)
      .get(key);
    request.onsuccess = () =>
      resolve((request.result as string | undefined) ?? null);
    request.onerror = () => resolve(null);
  });
}

/** Every stored entry, keyed by name. Fallback returns the localStorage keys. */
export async function idbLoadAll(): Promise<Map<string, string>> {
  const db = await openDb();
  const map = new Map<string, string>();
  if (!db) {
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)!;
      map.set(key, localStorage.getItem(key)!);
    }
    return map;
  }
  return new Promise((resolve) => {
    const store = db.transaction(STORE, "readonly").objectStore(STORE);
    const keysRequest = store.getAllKeys();
    const valuesRequest = store.getAll();
    keysRequest.onerror = () => resolve(map);
    valuesRequest.onerror = () => resolve(map);
    // getAllKeys() and getAll() both return in the same key order, so the
    // indexes line up.
    valuesRequest.onsuccess = () => {
      const keys = keysRequest.result as IDBValidKey[];
      const values = valuesRequest.result as string[];
      keys.forEach((key, index) => map.set(String(key), values[index]));
      resolve(map);
    };
  });
}

/** Writes a value, rejecting if storage is full so the caller can warn. */
export async function idbSet(key: string, value: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    localStorage.setItem(key, value);
    return;
  }
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).put(value, key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function idbRemove(key: string): Promise<void> {
  const db = await openDb();
  if (!db) {
    localStorage.removeItem(key);
    return;
  }
  return new Promise((resolve) => {
    const transaction = db.transaction(STORE, "readwrite");
    transaction.objectStore(STORE).delete(key);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => resolve();
  });
}
