"use client";
import { useSyncStatus } from "@/lib/sync";

/**
 * Whether the server is reachable, based on real sync/health results instead of
 * navigator.onLine (which iOS Safari can report false while the network works).
 */
export function useOnline() {
  const { status } = useSyncStatus();
  return status !== "offline";
}
