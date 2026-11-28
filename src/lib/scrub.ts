/**
 * Older builds saved a newly typed password as `password` on the user row,
 * which put it in localStorage and in the sync outbox. The row no longer
 * carries one (the account API does), so any copy still sitting in this
 * browser is removed before the first sync. `passwordHash` is the local/demo
 * credential and stays.
 */
export function stripPasswords(value: unknown): {
  value: unknown;
  changed: boolean;
} {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((item) => {
      const result = stripPasswords(item);
      changed = changed || result.changed;
      return result.value;
    });
    return { value: changed ? next : value, changed };
  }
  if (value && typeof value === "object") {
    let changed = false;
    const next: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === "password") {
        changed = true;
        continue;
      }
      const result = stripPasswords(item);
      changed = changed || result.changed;
      next[key] = result.value;
    }
    return { value: changed ? next : value, changed };
  }
  return { value, changed: false };
}

export function scrubStoredPasswords() {
  if (typeof window === "undefined") return;
  for (let index = 0; index < localStorage.length; index++) {
    const key = localStorage.key(index)!;
    if (!key.startsWith("choronai-")) continue;
    const raw = localStorage.getItem(key);
    if (!raw?.includes("password")) continue;
    try {
      const { value, changed } = stripPasswords(JSON.parse(raw));
      if (changed) localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Not JSON (e.g. a logo data URL): nothing to scrub.
    }
  }
}