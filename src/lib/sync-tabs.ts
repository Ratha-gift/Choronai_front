"use client";

export type WorkspaceAnswerMessage = {
  type: "workspace-answer";
  tab: string;
  user: string;
  since: number;
  remote: Record<string, unknown>;
};

export type CatalogMessage = {
  type: "catalog";
  tab: string;
  url: string;
  body: unknown;
  at: number;
};

export type TabMessage = WorkspaceAnswerMessage | CatalogMessage;

type Outgoing =
  | Omit<WorkspaceAnswerMessage, "tab">
  | Omit<CatalogMessage, "tab">;

const CHANNEL_NAME = "choronai-sync-v1";
const LEADER_KEY = "choronai-sync-leader-v1";
const TAB_KEY = "choronai-tab-id";
// One visible tab renews this on every 15 s poll; others wait for its results.
const LEADER_TTL = 35_000;

let tab = "";
let channel: BroadcastChannel | null = null;
let started = false;
const listeners = new Set<(message: TabMessage) => void>();

function tabId(): string {
  if (tab) return tab;
  try {
    tab = sessionStorage.getItem(TAB_KEY) ?? "";
    if (!tab) {
      tab =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `tab-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
      sessionStorage.setItem(TAB_KEY, tab);
    }
  } catch {
    tab = `tab-${Math.random().toString(36).slice(2)}`;
  }
  return tab;
}

function ensureChannel(): boolean {
  if (channel) return true;
  if (
    started ||
    typeof window === "undefined" ||
    typeof document === "undefined" ||
    typeof BroadcastChannel === "undefined"
  )
    return false;
  started = true;
  try {
    channel = new BroadcastChannel(CHANNEL_NAME);
    // Node's test runner keeps the process alive for an open channel.
    (channel as unknown as { unref?: () => void }).unref?.();
    channel.onmessage = (event: MessageEvent) => {
      const message = event.data as TabMessage | undefined;
      if (!message || typeof message !== "object") return;
      if (message.tab === tabId()) return;
      listeners.forEach((listener) => listener(message));
    };
  } catch {
    channel = null;
  }
  return channel !== null;
}

/** Whether tabs can share results instead of each one asking the server. */
export function tabSyncAvailable(): boolean {
  return ensureChannel();
}

export function subscribeTabMessages(listener: (message: TabMessage) => void) {
  ensureChannel();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function postTabMessage(message: Outgoing) {
  if (!ensureChannel() || !channel) return;
  try {
    channel.postMessage({ ...message, tab: tabId() });
  } catch {
    // A closed or unsupported channel only means tabs fetch for themselves.
  }
}

type Lease = { id: string; at: number };

function readLease(): Lease | null {
  try {
    const raw = localStorage.getItem(LEADER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Lease>;
    if (typeof parsed?.id !== "string" || typeof parsed?.at !== "number")
      return null;
    return { id: parsed.id, at: parsed.at };
  } catch {
    return null;
  }
}

function writeLease(lease: Lease) {
  try {
    localStorage.setItem(LEADER_KEY, JSON.stringify(lease));
  } catch {
    // Without storage every tab behaves as its own leader.
  }
}

/**
 * One tab per browser leads the server refresh; the others reuse its answer.
 * Returns true when this tab holds the lease (or tabs cannot coordinate).
 */
export function claimTabLeader(): boolean {
  if (!ensureChannel()) return true;
  const now = Date.now();
  const lease = readLease();
  if (lease && lease.id !== tabId() && now - lease.at < LEADER_TTL)
    return false;
  writeLease({ id: tabId(), at: now });
  return true;
}

export function releaseTabLeader() {
  if (!ensureChannel()) return;
  const lease = readLease();
  if (lease?.id !== tabId()) return;
  try {
    localStorage.removeItem(LEADER_KEY);
  } catch {
    // Nothing else to release.
  }
}
