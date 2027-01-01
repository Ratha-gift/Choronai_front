"use client";
import { getRows } from "@/data/collections";
import type { Row } from "@/data/types";
import { readStored, useStored, writeStored } from "./store";
import { hashLocalPassword } from "./pbkdf2";
import { markSignedIn } from "./activity";
import { notify } from "./toast";
import {
  connectWorkspace,
  disconnectWorkspace,
  flush,
  usesLaravel,
} from "./sync";

// UI session metadata is cached locally. The API independently authenticates
// every request using an opaque HttpOnly cookie backed by SQLite sessions.

export type Session = {
  userId: string;
  username: string;
  name: string;
  group: string;
  signedInAt: string;
  /** Address the user signed in from ("local" in development). */
  ip?: string;
  expiresAt: number;
};

const SESSION_KEY = "choronai-session-v1";
const NO_SESSION: Session | null = null;

const valid = (session: Session | null) =>
  session && session.expiresAt > Date.now() ? session : null;

/** The signed-in user, or null (also null before hydration). */
export function useSession() {
  const [session] = useStored(SESSION_KEY, NO_SESSION);
  return valid(session);
}

/** Username to stamp on new records. */
export const currentUsername = () =>
  valid(readStored(SESSION_KEY, NO_SESSION))?.username ?? "system";

/** The signed-in user is in the owner group (full rights, every branch). */
export const isOwner = () =>
  String(valid(readStored(SESSION_KEY, NO_SESSION))?.group).toLowerCase() ===
  "owner";

export type LoginResult =
  | "ok"
  | "invalid"
  | "inactive"
  | "throttled"
  | "unavailable";

export async function login(
  username: string,
  password: string,
  remember: boolean,
): Promise<LoginResult> {
  try {
    // The Laravel token is the real sign-in. The local SQLite session is only
    // needed by the offline demo mode (CHORONAI_WORKSPACE=local), so its
    // failure does not block signing in.
    await fetch("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, remember }),
    }).catch(() => undefined);

    const apiResponse = await fetch("/api/backend/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password, remember }),
    });
    if (!apiResponse.ok) {
      await fetch("/api/session", { method: "DELETE" }).catch(() => {});
      if (apiResponse.status === 403) return "inactive";
      if (apiResponse.status === 429) return "throttled";
      return apiResponse.status >= 500 ? "unavailable" : "invalid";
    }
    const { session } = await apiResponse.json();
    markSignedIn();
    writeStored(SESSION_KEY, NO_SESSION, session);
    // Loading the workspace can take a while on a new device; let the login
    // screen leave right away and show the loader until the data is ready.
    void connectWorkspace(
      session.username,
      session.group.toLowerCase() === "owner",
    ).catch(async () => {
      disconnectWorkspace();
      writeStored(SESSION_KEY, NO_SESSION, null);
      await fetch("/api/backend/session", { method: "DELETE" }).catch(
        () => undefined,
      );
      notify(
        "Cannot load the shared database. Check the connection. / មិនអាចភ្ជាប់ទិន្នន័យបាន។ សូមពិនិត្យការតភ្ជាប់។",
        "error",
      );
    });
    return "ok";
  } catch {
    return "unavailable";
  }
}

export const logout = async () => {
  await flush();
  await Promise.all([
    fetch("/api/session", { method: "DELETE" }).catch(() => {}),
    fetch("/api/backend/session", { method: "DELETE" }).catch(() => {}),
  ]);
  disconnectWorkspace();
  writeStored(SESSION_KEY, NO_SESSION, null);
};

/**
 * Turns the form's plain `password` into what the user row stores. Returns an
 * error message key when the user record is not acceptable.
 *
 * With the Laravel server the values carry no password at all: the plaintext
 * is returned beside them and handed to PUT users/{user}/password, so it never
 * enters the synced collection or the browser's saved outbox.
 */
export type UserError = "usernameTaken" | "passwordRequired" | "passwordShort";

export type PreparedUser =
  | { error: UserError }
  | { values: Record<string, unknown>; password?: string };

export async function prepareUser(
  values: Record<string, unknown>,
  existing?: Row,
): Promise<PreparedUser> {
  const { password, ...rest } = values;
  const username = String(rest.username ?? "")
    .trim()
    .toLowerCase();
  const taken = getRows("users").some(
    (row) =>
      String(row.username).toLowerCase() === username &&
      row.id !== existing?.id,
  );
  if (taken) return { error: "usernameTaken" };
  const text = String(password ?? "");
  if (!text && !existing) return { error: "passwordRequired" };
  if (text && text.length < 6) return { error: "passwordShort" };
  if (!text) return { values: { ...rest, username } };
  if (usesLaravel()) return { values: { ...rest, username }, password: text };
  return {
    values: { ...rest, username, passwordHash: await hashLocalPassword(text) },
  };
}
