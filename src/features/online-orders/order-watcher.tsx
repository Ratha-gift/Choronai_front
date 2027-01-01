"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useCollection } from "@/data/collections";
import { inScope } from "@/features/settings/branch-tree";
import { usePermissions } from "@/features/settings/permissions";
import { useLanguage } from "@/i18n";
import { useSession } from "@/lib/auth";
import { checkPrintAgent } from "@/lib/print-agent";
import { useStored } from "@/lib/store";
import { notify } from "@/lib/toast";
import {
  ApiError,
  claimOrderSlip,
  fetchFeed,
  releaseOrderSlip,
  type OnlineOrder,
} from "./api";
import { OrderSlip } from "./order-slip";
import { useOnlineOrdersEnabled } from "./settings";

const POLL_MS = 5000;
const BOARD_KEY = "choronai-online-board-branch-v1";
const SOUND_KEY = "choronai-online-orders-sound-v1";
const AGENT_WARN_MS = 60000;
const PRINT_RETRY_MS = 30000;

export function OnlineOrderWatcher() {
  const pathname = usePathname();
  const router = useRouter();
  const session = useSession();
  const { l } = useLanguage();
  const warehouses = useCollection("warehouses").rows;
  const { can, warehouseNames } = usePermissions();
  const onlineOrdersOn = useOnlineOrdersEnabled();
  const [savedBranchId] = useStored<string>(
    `${BOARD_KEY}:${session?.username ?? ""}`,
    "",
  );
  const [soundEnabled] = useStored<boolean>(SOUND_KEY, true);

  const [queueState, setQueueState] = useState<{
    warehouseId: string;
    orders: OnlineOrder[];
  } | null>(null);
  const knownRef = useRef<{
    warehouseId: string;
    ids: Set<string>;
  } | null>(null);
  const inFlightRef = useRef<Set<string>>(new Set());
  const pollSeqRef = useRef(0);
  const audioRef = useRef<AudioContext | null>(null);
  const soundEnabledRef = useRef(soundEnabled);
  const lastAgentWarnRef = useRef(0);
  const failedUntilRef = useRef<Map<string, number>>(new Map());
  const [audioReady, setAudioReady] = useState(false);

  // Same branch resolution as the Branch Board, so a slip only ever prints on
  // the machine that owns that branch: one allowed warehouse is locked, a
  // multi-branch user keeps whatever branch they last picked on the board.
  const allowedWarehouses = useMemo(
    () => warehouses.filter((row) => inScope(warehouseNames, row.name)),
    [warehouses, warehouseNames],
  );

  const warehouseId = useMemo(() => {
    if (allowedWarehouses.length === 1) return String(allowedWarehouses[0].id);
    return allowedWarehouses.some((row) => String(row.id) === savedBranchId)
      ? savedBranchId
      : "";
  }, [allowedWarehouses, savedBranchId]);

  const active =
    onlineOrdersOn &&
    can("onlineOrders.fulfill") &&
    !!warehouseId &&
    !pathname.startsWith("/online-orders");
  const queue =
    active && queueState?.warehouseId === warehouseId ? queueState.orders : [];

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  const ensureAudio = useCallback(async (): Promise<AudioContext | null> => {
    try {
      if (!audioRef.current) {
        const Ctor =
          window.AudioContext ??
          (
            window as unknown as {
              webkitAudioContext?: typeof AudioContext;
            }
          ).webkitAudioContext;
        if (!Ctor) return null;
        audioRef.current = new Ctor();
      }
      const ctx = audioRef.current;
      if (ctx.state === "suspended") await ctx.resume();
      const ready = ctx.state === "running";
      setAudioReady(ready);
      return ready ? ctx : null;
    } catch {
      return null;
    }
  }, []);

  const playChime = useCallback(async () => {
    const ctx = audioRef.current;
    if (!ctx || ctx.state !== "running") return false;
    try {
      const start = ctx.currentTime + 0.03;
      const notes: [number, number, number][] = [
        [0, 988, 0.22],
        [0.24, 784, 0.22],
        [0.48, 988, 0.22],
        [0.72, 784, 0.22],
        [1.02, 1175, 0.13],
        [1.2, 1175, 0.13],
        [1.38, 1175, 0.2],
      ];
      for (const [offset, freq, length] of notes) {
        for (const [type, level] of [
          ["square", 0.2],
          ["sine", 0.36],
        ] as const) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = type;
          osc.frequency.setValueAtTime(freq, start + offset);
          gain.gain.setValueAtTime(0.0001, start + offset);
          gain.gain.exponentialRampToValueAtTime(level, start + offset + 0.015);
          gain.gain.exponentialRampToValueAtTime(
            0.0001,
            start + offset + length,
          );
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(start + offset);
          osc.stop(start + offset + length + 0.02);
        }
      }
      return true;
    } catch {
      return false;
    }
  }, []);

  const requestNotificationPermission = useCallback(() => {
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "default") {
      void Promise.resolve(Notification.requestPermission()).catch(() => {});
    }
  }, []);

  const showDesktopNotification = useCallback(
    (order: OnlineOrder) => {
      if (typeof Notification === "undefined") return;
      if (Notification.permission !== "granted") return;
      try {
        const notification = new Notification(`Choronai ${order.reference}`, {
          body: `${
            order.customerName ||
            order.customer ||
            l(["New order", "កម្មង់ថ្មី"])
          } · ${order.items.length}`,
          tag: order.id,
          requireInteraction: true,
        });
        notification.onclick = () => {
          window.focus();
          router.push("/online-orders");
          notification.close();
        };
      } catch {
        // Some browsers only allow notifications from a service worker.
      }
    },
    [l, router],
  );

  const claimAndPrint = useCallback(
    async (order: OnlineOrder) => {
      if (inFlightRef.current.has(order.id)) return;
      inFlightRef.current.add(order.id);
      try {
        const result = await claimOrderSlip(order.id);
        if (!result.claimed) return;
        const updated = result.order ?? order;
        setQueueState((old) => {
          if (!old || old.warehouseId !== warehouseId)
            return { warehouseId, orders: [updated] };
          if (old.orders.some((item) => item.id === updated.id)) return old;
          return { warehouseId, orders: [...old.orders, updated] };
        });
        notify(
          l([
            `New order ${updated.reference} — printing slip`,
            `កម្មង់ថ្មី ${updated.reference} — កំពុងបោះពុម្ពសន្លឹក`,
          ]),
          "info",
        );
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return;
      } finally {
        inFlightRef.current.delete(order.id);
      }
    },
    [l, warehouseId],
  );

  const handleAgentPrintFailed = useCallback((order: OnlineOrder) => {
    failedUntilRef.current.set(order.id, Date.now() + PRINT_RETRY_MS);
    void releaseOrderSlip(order.id).catch(() => undefined);
  }, []);

  const poll = useCallback(async () => {
    if (!warehouseId) return;
    const seq = ++pollSeqRef.current;
    try {
      const response = await fetchFeed(warehouseId);
      if (seq !== pollSeqRef.current) return;
      const orders = Array.isArray(response.orders) ? response.orders : [];
      const ids = new Set(orders.map((order) => order.id));
      for (const id of Array.from(failedUntilRef.current.keys())) {
        if (!ids.has(id)) failedUntilRef.current.delete(id);
      }
      const known = knownRef.current;
      if (!known || known.warehouseId !== warehouseId) {
        knownRef.current = { warehouseId, ids };
      } else {
        const fresh = orders.filter((order) => !known.ids.has(order.id));
        ids.forEach((id) => known.ids.add(id));
        if (fresh.length) {
          if (soundEnabledRef.current) void playChime();
          fresh.forEach((order) => showDesktopNotification(order));
        }
      }

      const now = Date.now();
      const pending = orders.filter(
        (order) =>
          !order.slipPrintedAt &&
          !inFlightRef.current.has(order.id) &&
          (failedUntilRef.current.get(order.id) ?? 0) <= now,
      );
      if (pending.length) {
        if (!(await checkPrintAgent())) {
          const now = Date.now();
          if (now - lastAgentWarnRef.current > AGENT_WARN_MS) {
            lastAgentWarnRef.current = now;
            notify(
              l([
                "Print Agent is not running; order slips are waiting.",
                "Print Agent មិនទាន់ដំណើរការទេ — សន្លឹកកម្មង់កំពុងរង់ចាំ។",
              ]),
              "error",
            );
          }
        } else {
          for (const order of pending) void claimAndPrint(order);
        }
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return;
    }
  }, [claimAndPrint, l, playChime, showDesktopNotification, warehouseId]);

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const tick = () => {
      if (!stopped) void poll();
    };
    tick();
    const timer = window.setInterval(tick, POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [active, poll]);

  useEffect(() => {
    if (!active) return;
    void ensureAudio();
    requestNotificationPermission();
  }, [active, ensureAudio, requestNotificationPermission]);

  useEffect(() => {
    if (!active || audioReady) return;
    const unlock = () => {
      void ensureAudio();
      requestNotificationPermission();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [active, audioReady, ensureAudio, requestNotificationPermission]);

  if (queue.length === 0) return null;
  return (
    <OrderSlip
      key={queue[0].id}
      order={queue[0]}
      autoPrint
      silentPrintOnly
      onAgentPrintFailed={handleAgentPrintFailed}
      onClose={() =>
        setQueueState((old) =>
          old && old.warehouseId === warehouseId
            ? { warehouseId, orders: old.orders.slice(1) }
            : old,
        )
      }
    />
  );
}
