"use client";
import { useSettings } from "@/features/settings/store";

const OFF = ["0", "false", "disable", "disabled", "no", "off"];

/** Settings → System Settings → Online Orders switch; missing means on. */
export const onlineOrdersEnabled = (value: unknown): boolean =>
  !OFF.includes(String(value ?? "").trim().toLowerCase());

export function useOnlineOrdersEnabled(): boolean {
  const [system] = useSettings("system");
  return onlineOrdersEnabled(system.onlineOrdersEnabled);
}
