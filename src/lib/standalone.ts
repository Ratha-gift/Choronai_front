"use client";
import { useSyncExternalStore } from "react";

const STANDALONE = "(display-mode: standalone)";

/** Opens POS in a normal Chrome window (registered by Choronai POS.exe). */
export const POS_LAUNCHER = "choronai-pos://open";

/** True in the installed/kiosk app window (Chrome --app), false in normal tabs. */
export function useStandalone() {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(STANDALONE);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(STANDALONE).matches,
    () => false,
  );
}
