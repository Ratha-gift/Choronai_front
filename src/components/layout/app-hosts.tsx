"use client";
import { useEffect, useRef } from "react";
import { Icon } from "@/components/icons";
import { ConfirmHost } from "@/components/ui/confirm";
import { useLanguage } from "@/i18n";
import {
  hydrateStore,
  markHydrated,
  readStored,
  writeStored,
} from "@/lib/store";
import {
  checkConnection,
  connectWorkspace,
  pollWorkspace,
  refreshWorkspace,
} from "@/lib/sync";
import { claimTabLeader, releaseTabLeader } from "@/lib/sync-tabs";
import type { Session } from "@/lib/auth";
import { SyncStatus } from "./sync-status";
import { IdleLogout } from "./idle-logout";
import { useToast } from "@/lib/toast";
let initialization: Promise<void> | undefined;

/** Global overlays (toast, confirm dialog) and the <html lang> attribute. */
export function AppHosts() {
  const { language } = useLanguage();
  useEffect(() => {
    const initialize = async () => {
      // Load the cache from IndexedDB (and migrate any legacy localStorage
      // data) before reading the session, so stored values are available.
      await hydrateStore();
      const session = readStored<Session | null>("choronai-session-v1", null);
      if (session) {
        try {
          await connectWorkspace(
            session.username,
            session.group.toLowerCase() === "owner",
          );
        } catch {
          writeStored("choronai-session-v1", null, null);
        }
      }
      markHydrated();
    };
    initialization ??= initialize();
    // A hidden tab polls nothing: it refreshes once as soon as it is shown
    // again, so the data is never older than one interval when it matters.
    // The poll and the reconnect hand-over are coordinated across the tabs of
    // this browser (src/lib/sync-tabs.ts), so only one of them asks the server.
    const tick = () => {
      if (!document.hidden) pollWorkspace(false);
    };
    const shown = () => {
      if (document.hidden) {
        releaseTabLeader();
        return;
      }
      // A tab that was hidden may have missed shared answers; catch it up.
      claimTabLeader();
      void refreshWorkspace();
    };
    // Browser online/offline events are only hints: confirm with /api/health
    // instead of trusting navigator.onLine (which is unreliable on iOS Safari).
    const connectionHint = () => void checkConnection();
    const leave = () => releaseTabLeader();
    const timer = setInterval(tick, 15_000);
    window.addEventListener("online", connectionHint);
    window.addEventListener("offline", connectionHint);
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", connectionHint);
      window.removeEventListener("offline", connectionHint);
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("pagehide", leave);
    };
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  return (
    <>
      <ConfirmHost />
      <SyncStatus />
      <IdleLogout />
      <ToastHost />
    </>
  );
}

/**
 * The notification is a popover, so it is drawn on the browser's top layer:
 * above an open dialog and its dark backdrop, which no z-index can beat.
 */
function ToastHost() {
  const toast = useToast();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el?.showPopover) return;
    if (!toast) {
      if (el.matches(":popover-open")) el.hidePopover();
      return;
    }
    // Re-showing puts it above a dialog opened after it.
    if (el.matches(":popover-open")) el.hidePopover();
    el.showPopover();
  }, [toast]);
  const icon =
    toast?.kind === "error" ? "alert" : toast?.kind === "info" ? "info" : "check";
  return (
    <div
      ref={ref}
      popover="manual"
      key={toast?.id}
      className={`toast ${toast?.kind ?? ""}`}
      role={toast?.kind === "error" ? "alert" : "status"}
    >
      {toast && (
        <>
          <span className="toast-icon">
            <Icon name={icon} size={16} />
          </span>
          <span>{toast.text}</span>
        </>
      )}
    </div>
  );
}
