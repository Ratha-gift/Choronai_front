/**
 * Persistent copy of the last synced workspace, kept in IndexedDB because the
 * full history is far larger than localStorage's ~5 MB quota. On reload the
 * app restores this copy at once and asks Laravel only for rows changed since
 * its revision (`?since=`), instead of downloading and parsing every sale.
 */
export type CachedWorkspace = {
  version: number;
  revision: number;
  scope: string;
  savedAt: number;
  data: Record<string, unknown>;
};

const CACHE_VERSION = 1;
const DB_NAME = "choronai-workspace-cache";
const STORE_NAME = "snapshots";
const DB_VERSION = 1;

// Used by tests and browsers without IndexedDB; a page reload starts empty.
const memory = new Map<string, CachedWorkspace>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function valid(record: unknown): CachedWorkspace | null {
  const value = record as CachedWorkspace | null | undefined;
  if (
    !value ||
    value.version !== CACHE_VERSION ||
    typeof value.revision !== "number" ||
    !Number.isFinite(value.revision) ||
    !value.data ||
    typeof value.data !== "object" ||
    Array.isArray(value.data)
  )
    return null;
  return value;
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME))
            db.createObjectStore(STORE_NAME);
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => db.close();
          resolve(db);
        };
        request.onerror = () => resolve(null);
        request.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function loadWorkspaceCache(
  username: string,
): Promise<CachedWorkspace | null> {
  if (!username) return null;
  const db = await openDb();
  if (!db) return valid(memory.get(username));
  return new Promise((resolve) => {
    try {
      const request = db
        .transaction(STORE_NAME, "readonly")
        .objectStore(STORE_NAME)
        .get(username);
      request.onsuccess = () => resolve(valid(request.result));
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveWorkspaceCache(
  username: string,
  revision: number,
  scope: string,
  data: Record<string, unknown>,
): Promise<void> {
  if (!username || !Number.isFinite(revision) || !data) return;
  const record: CachedWorkspace = {
    version: CACHE_VERSION,
    revision,
    scope: scope || "",
    savedAt: Date.now(),
    data,
  };
  const db = await openDb();
  if (!db) {
    try {
      memory.set(
        username,
        typeof structuredClone === "function"
          ? structuredClone(record)
          : record,
      );
    } catch {
      memory.set(username, record);
    }
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(record, username);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearWorkspaceCache(username: string): Promise<void> {
  if (!username) return;
  const db = await openDb();
  if (!db) {
    memory.delete(username);
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(username);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
