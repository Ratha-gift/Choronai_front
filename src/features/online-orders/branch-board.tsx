"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { putServerRows, useCollection } from "@/data/collections";
import type { Payment as DataPayment, LineItem, Row } from "@/data/types";
import { branchReceipt } from "@/features/pos/branch-receipt";
import { PaymentModal, type Payment } from "@/features/pos/payment-modal";
import { Receipt } from "@/features/pos/pos-screen";
import { LOGO_KEY, NO_LOGO } from "@/features/settings/change-logo";
import { shopBranchForWarehouse } from "@/features/settings/branch-tree";
import { useSettings } from "@/features/settings/store";
import { pick, useLanguage } from "@/i18n";
import { formatDate, formatMoney, formatUsd, toNumber } from "@/lib/format";
import { useSession } from "@/lib/auth";
import { checkPrintAgent } from "@/lib/print-agent";
import { useStored } from "@/lib/store";
import { refreshWorkspace } from "@/lib/sync";
import { notify } from "@/lib/toast";
import {
  ApiError,
  acceptOnlineOrder,
  cancelOnlineOrder,
  claimOrderSlip,
  confirmOrderPayment,
  fetchFeed,
  releaseOrderSlip,
  getCurrentRegister,
  openRegister,
  readyOnlineOrder,
  type ConfirmPaymentBody,
  type OnlineOrder,
  type SaleRecord,
} from "./api";
import { errorMessage, warehouseLabel } from "./online-orders-page";
import { OrderSlip } from "./order-slip";
import { orderChannelLabel, orderStatusLabel } from "./labels";

const SOUND_KEY = "choronai-online-orders-sound-v1";
const BOARD_POLL_MS = 5000;
const ALERT_REPEAT_MS = 6000;
const AGENT_WARN_MS = 60000;
const PRINT_RETRY_MS = 30000;
const isActive = (order: OnlineOrder) =>
  order.status === "new" ||
  order.status === "preparing" ||
  order.status === "ready";

export function BranchBoard({
  warehouses,
  lockedWarehouseId,
  canTakePayment,
}: {
  warehouses: Row[];
  lockedWarehouseId: string;
  canTakePayment: boolean;
}) {
  const { l, t, language } = useLanguage();
  const session = useSession();
  const branches = useCollection("branches").rows;
  const currencies = useCollection("currencies").rows;
  const [system] = useSettings("system");
  const [logo] = useStored(LOGO_KEY, NO_LOGO);
  const rate =
    toNumber(currencies.find((row) => row.code === "USD")?.rate) || 4100;
  const [savedBranchId, setSavedBranchId] = useStored<string>(
    `choronai-online-board-branch-v1:${session?.username ?? ""}`,
    "",
  );
  useEffect(() => {
    if (
      !lockedWarehouseId &&
      savedBranchId &&
      !warehouses.some((row) => String(row.id) === savedBranchId)
    )
      setSavedBranchId("");
  }, [lockedWarehouseId, savedBranchId, warehouses, setSavedBranchId]);
  const warehouseId = lockedWarehouseId || savedBranchId;
  const selectedWarehouse = warehouses.find(
    (row) => String(row.id) === warehouseId,
  );
  const activeWarehouseId = selectedWarehouse
    ? String(selectedWarehouse.id)
    : "";

  const [soundEnabled, setSoundEnabled] = useStored<boolean>(SOUND_KEY, true);
  const soundEnabledRef = useRef(soundEnabled);
  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);
  const audioRef = useRef<AudioContext | null>(null);
  const [audioReady, setAudioReady] = useState(false);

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
      // Ding-dong twice, then a triple beep: audible across a noisy shop.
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

  useEffect(() => {
    // The kiosk window may allow audio without a click; try right away.
    void ensureAudio();
  }, [ensureAudio]);

  useEffect(() => {
    if (audioReady) return;
    const unlock = () => {
      void ensureAudio();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [audioReady, ensureAudio]);

  const [feedOrders, setFeedOrders] = useState<OnlineOrder[]>([]);
  const [loadedOnce, setLoadedOnce] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [lastSync, setLastSync] = useState("");
  const [arrived, setArrived] = useState<OnlineOrder[]>([]);
  const [slipQueue, setSlipQueue] = useState<
    { order: OnlineOrder; auto: boolean }[]
  >([]);
  const knownRef = useRef<Set<string> | null>(null);
  const slipInFlightRef = useRef<Set<string>>(new Set());
  const failedUntilRef = useRef<Map<string, number>>(new Map());
  const lastAgentWarnRef = useRef(0);
  const pollSeqRef = useRef(0);

  const enqueueSlip = useCallback(
    (order: OnlineOrder, auto = false) => {
      setSlipQueue((old) =>
        old.some((item) => item.order.id === order.id)
          ? old
          : [...old, { order, auto }],
      );
    },
    [setSlipQueue],
  );

  const handleAutoPrintFailed = useCallback((order: OnlineOrder) => {
    failedUntilRef.current.set(order.id, Date.now() + PRINT_RETRY_MS);
    void releaseOrderSlip(order.id).catch(() => undefined);
  }, []);

  const claimAndQueue = useCallback(
    async (order: OnlineOrder) => {
      if (slipInFlightRef.current.has(order.id)) return;
      slipInFlightRef.current.add(order.id);
      try {
        const result = await claimOrderSlip(order.id);
        const updated = result.order ?? order;
        setFeedOrders((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        if (result.claimed) enqueueSlip(updated, true);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401)
          setLoadError(error.message);
      } finally {
        slipInFlightRef.current.delete(order.id);
      }
    },
    [enqueueSlip],
  );

  const poll = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!activeWarehouseId) return;
      const seq = ++pollSeqRef.current;
      if (!options?.silent) setLoading(true);
      try {
        const response = await fetchFeed(activeWarehouseId);
        if (seq !== pollSeqRef.current) return;
        const orders = Array.isArray(response.orders) ? response.orders : [];
        setFeedOrders(orders);
        setLoadError("");
        setLoadedOnce(true);
        setLastSync(new Date().toISOString());
        const ids = new Set(orders.map((order) => order.id));
        for (const id of Array.from(failedUntilRef.current.keys())) {
          if (!ids.has(id)) failedUntilRef.current.delete(id);
        }
        if (knownRef.current === null) {
          knownRef.current = new Set(ids);
        } else {
          const fresh = orders.filter(
            (order) => !knownRef.current!.has(order.id),
          );
          ids.forEach((id) => knownRef.current!.add(id));
          if (fresh.length) {
            setArrived((prev) => [
              ...fresh,
              ...prev.filter(
                (item) => !fresh.some((order) => order.id === item.id),
              ),
            ]);
            if (soundEnabledRef.current) void playChime();
          }
        }
        const now = Date.now();
        const pending = orders.filter(
          (order) =>
            !order.slipPrintedAt &&
            !slipInFlightRef.current.has(order.id) &&
            (failedUntilRef.current.get(order.id) ?? 0) <= now,
        );
        if (pending.length) {
          const agent = await checkPrintAgent();
          if (seq !== pollSeqRef.current) return;
          if (agent) {
            for (const order of pending) void claimAndQueue(order);
          } else if (now - lastAgentWarnRef.current > AGENT_WARN_MS) {
            lastAgentWarnRef.current = now;
            notify(
              l([
                "Print Agent is not running; order slips are waiting.",
                "Print Agent មិនទាន់ដំណើរការទេ — សន្លឹកកម្មង់កំពុងរង់ចាំ។",
              ]),
              "error",
            );
          }
        }
      } catch (error) {
        if (seq === pollSeqRef.current) setLoadError(errorMessage(error));
      } finally {
        if (seq === pollSeqRef.current) setLoading(false);
      }
    },
    [activeWarehouseId, claimAndQueue, l, playChime],
  );

  useEffect(() => {
    knownRef.current = null;
    setFeedOrders([]);
    setArrived([]);
    setLoadedOnce(false);
    setLoadError("");
    setLastSync("");
    setSlipQueue([]);
    failedUntilRef.current.clear();
    lastAgentWarnRef.current = 0;
  }, [activeWarehouseId]);

  useEffect(() => {
    if (!activeWarehouseId) return;
    void poll();
    const timer = window.setInterval(
      () => void poll({ silent: true }),
      BOARD_POLL_MS,
    );
    const onVisible = () => {
      if (document.visibilityState === "visible") void poll({ silent: true });
    };
    const onOnline = () => void poll({ silent: true });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [activeWarehouseId, poll]);

  // Keep ringing every few seconds while a new order is still unacknowledged.
  const arrivedCount = arrived.length;
  useEffect(() => {
    if (!arrivedCount || !soundEnabled) return;
    let stopped = false;
    const timer = window.setInterval(() => {
      void ensureAudio().then((ctx) => {
        if (ctx && !stopped) void playChime();
      });
    }, ALERT_REPEAT_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [arrivedCount, soundEnabled, ensureAudio, playChime]);

  const wasAudioReady = useRef(false);
  useEffect(() => {
    if (audioReady && !wasAudioReady.current && arrivedCount && soundEnabled)
      void playChime();
    wasAudioReady.current = audioReady;
  }, [audioReady, arrivedCount, soundEnabled, playChime]);

  useEffect(() => {
    if (!arrivedCount) return;
    const base = document.title;
    const alertTitle = pick(
      ["NEW ORDER — Choronai", "មានការកម្មង់ថ្មី — Choronai"],
      language,
    );
    let on = true;
    document.title = alertTitle;
    const timer = window.setInterval(() => {
      on = !on;
      document.title = on ? alertTitle : base;
    }, 1000);
    return () => {
      window.clearInterval(timer);
      document.title = base;
    };
  }, [arrivedCount, language]);

  const [busy, setBusy] = useState<Record<string, string>>({});
  const busyRef = useRef<Set<string>>(new Set());
  const applyOrderUpdate = useCallback((updated: OnlineOrder) => {
    setFeedOrders((prev) =>
      prev
        .map((item) => (item.id === updated.id ? updated : item))
        .filter(isActive),
    );
  }, []);
  const runAction = async (
    order: OnlineOrder,
    action: "accept" | "ready" | "cancel",
    request: () => Promise<OnlineOrder>,
    successText: string,
  ) => {
    if (busyRef.current.has(order.id)) return;
    busyRef.current.add(order.id);
    setBusy((prev) => ({ ...prev, [order.id]: action }));
    try {
      const updated = await request();
      applyOrderUpdate(updated);
      if (!isActive(updated)) {
        setArrived((prev) => prev.filter((item) => item.id !== order.id));
      }
      notify(successText);
    } catch (error) {
      notify(errorMessage(error), "error");
      void poll({ silent: true });
    } finally {
      busyRef.current.delete(order.id);
      setBusy((prev) => {
        const next = { ...prev };
        delete next[order.id];
        return next;
      });
    }
  };

  const [cancelTarget, setCancelTarget] = useState<OnlineOrder | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const confirmCancel = async () => {
    const target = cancelTarget;
    if (!target) return;
    const reason = cancelReason.trim();
    setCancelTarget(null);
    setCancelReason("");
    await runAction(
      target,
      "cancel",
      () => cancelOnlineOrder(target.id, reason || undefined),
      l(["Order cancelled", "បានបោះបង់ការកម្មង់"]),
    );
  };

  const [checkingPay, setCheckingPay] = useState<string | null>(null);
  const [payOrder, setPayOrder] = useState<OnlineOrder | null>(null);
  const [quickRegister, setQuickRegister] = useState<OnlineOrder | null>(null);
  const [paidReceipt, setPaidReceipt] = useState<{
    sale: SaleRecord;
    order: OnlineOrder;
  } | null>(null);
  const payingRef = useRef(false);
  const [paying, setPaying] = useState(false);

  const mismatch = (warehouse?: string | null) =>
    notify(
      l([
        `You have an open register at ${warehouse || "another branch"}. Close it in POS before taking payment for this branch.`,
        `អ្នកមានបញ្ជរបើកនៅ ${warehouse || "សាខាផ្សេង"}។ សូមបិទវានៅ POS មុននឹងទទួលប្រាក់សម្រាប់សាខានេះ។`,
      ]),
      "error",
    );

  /** Re-checks the register after a refused payment (it may be closed in POS meanwhile). */
  const recheckRegister = async (order: OnlineOrder) => {
    try {
      const current = await getCurrentRegister();
      const register = current.register;
      if (!register) {
        setQuickRegister(order);
        return;
      }
      if (String(register.warehouseId) !== String(order.warehouseId)) {
        const name =
          register.warehouse ||
          warehouses.find(
            (row) => String(row.id) === String(register.warehouseId),
          )?.name ||
          "";
        mismatch(name ? String(name) : null);
      }
    } catch {
      // The original refusal message stands when the check cannot reach the server.
    }
  };

  const startPayment = async (order: OnlineOrder) => {
    if (!canTakePayment || checkingPay || payingRef.current) return;
    setCheckingPay(order.id);
    try {
      const current = await getCurrentRegister();
      const register = current.register;
      if (!register) {
        setQuickRegister(order);
        return;
      }
      if (String(register.warehouseId) !== String(order.warehouseId)) {
        const name =
          register.warehouse ||
          warehouses.find(
            (row) => String(row.id) === String(register.warehouseId),
          )?.name ||
          "";
        mismatch(name ? String(name) : null);
        return;
      }
      setPayOrder(order);
    } catch (error) {
      notify(errorMessage(error), "error");
    } finally {
      setCheckingPay(null);
    }
  };

  const afterRegisterOpened = async (order: OnlineOrder) => {
    setQuickRegister(null);
    void refreshWorkspace();
    try {
      const current = await getCurrentRegister();
      const register = current.register;
      if (!register) {
        notify(
          l([
            "Could not find your open register. Please try again.",
            "រកមិនឃើញបញ្ជរបើករបស់អ្នកទេ។ សូមព្យាយាមម្តងទៀត។",
          ]),
          "error",
        );
        return;
      }
      if (String(register.warehouseId) !== String(order.warehouseId)) {
        const name =
          register.warehouse ||
          warehouses.find(
            (row) => String(row.id) === String(register.warehouseId),
          )?.name ||
          "";
        notify(
          l([
            `You have an open register at ${name || "another branch"}. Close it in POS before taking payment for this branch.`,
            `អ្នកមានបញ្ជរបើកនៅ ${name || "សាខាផ្សេង"}។ សូមបិទវានៅ POS មុននឹងទទួលប្រាក់សម្រាប់សាខានេះ។`,
          ]),
          "error",
        );
        return;
      }
      setPayOrder(order);
    } catch (error) {
      notify(errorMessage(error), "error");
    }
  };

  const submitPayment = async (order: OnlineOrder, payment: Payment) => {
    if (payingRef.current) return;
    payingRef.current = true;
    setPaying(true);
    try {
      const note = [payment.saleNote, payment.staffNote]
        .map((text) => text.trim())
        .filter(Boolean)
        .join(" — ");
      const body: ConfirmPaymentBody = {
        date: payment.date ? new Date(payment.date).toISOString() : undefined,
        note: note || undefined,
        payment: {
          method: payment.method,
          tenderedRiel: Math.round(toNumber(payment.tendered)),
          tenderedUsd: 0,
          rate,
          round: !!payment.round,
        },
        payments: payment.parts.map((part) => ({
          method: part.method,
          amount: Math.round(toNumber(part.amount)),
        })),
      };
      const result = await confirmOrderPayment(order.id, body);
      setFeedOrders((prev) => prev.filter((item) => item.id !== order.id));
      setArrived((prev) => prev.filter((item) => item.id !== order.id));
      setPayOrder(null);
      setPaidReceipt({ sale: result.sale, order: result.order });
      notify(
        l([
          `Payment confirmed — sale ${result.sale?.reference || order.reference} created.`,
          `បានបញ្ជាក់ការទូទាត់ — បង្កើតការលក់ ${result.sale?.reference || order.reference} រួចរាល់។`,
        ]),
      );
      void refreshWorkspace();
    } catch (error) {
      notify(errorMessage(error), "error");
      if (
        error instanceof ApiError &&
        (error.status === 404 || error.status === 409)
      ) {
        setPayOrder(null);
        void poll({ silent: true });
        // The register may have been closed in POS while this payment was open.
        if (error.status === 409) await recheckRegister(order);
      }
    } finally {
      payingRef.current = false;
      setPaying(false);
    }
  };

  const arrivedIds = useMemo(
    () => new Set(arrived.map((order) => order.id)),
    [arrived],
  );
  const branchName = selectedWarehouse
    ? [selectedWarehouse.branch, selectedWarehouse.name]
        .filter(Boolean)
        .join(" · ") || String(selectedWarehouse.name)
    : "";

  return (
    <div className="order-board">
      <div className="order-board-toolbar">
        <div className="order-board-branch">
          <span className="field-label">{l(["Branch", "សាខា"])}</span>
          {lockedWarehouseId ? (
            <span className="order-branch-fixed">{branchName}</span>
          ) : (
            <Select
              ariaLabel={l(["Branch to watch", "សាខាដែលត្រូវតាមដាន"])}
              value={savedBranchId}
              placeholder={l(["Choose branch…", "ជ្រើសសាខា…"])}
              options={warehouses.map((row) => ({
                value: String(row.id),
                label: warehouseLabel(row),
              }))}
              onChange={setSavedBranchId}
            />
          )}
        </div>
        <div className="order-board-controls">
          {!audioReady && soundEnabled && (
            <button
              type="button"
              className="btn btn-warning btn-xs"
              onClick={() => {
                void ensureAudio().then((ctx) => {
                  if (ctx) void playChime();
                });
              }}
            >
              <Icon name="alert" size={14} />{" "}
              {l(["Enable sound alert", "បើកសំឡេងរោទិ៍"])}
            </button>
          )}
          <label className="order-sound-toggle">
            <input
              type="checkbox"
              checked={soundEnabled}
              onChange={(event) => setSoundEnabled(event.target.checked)}
            />
            {l(["Sound alert", "សំឡេងរោទិ៍"])}
          </label>
          <button
            type="button"
            className="btn btn-default btn-xs"
            disabled={!audioReady}
            onClick={() => void playChime()}
          >
            {l(["Test sound", "សាកសំឡេង"])}
          </button>
          <button
            type="button"
            className="btn btn-default btn-xs"
            disabled={!activeWarehouseId || loading}
            onClick={() => void poll()}
          >
            <Icon name="refresh" size={14} /> {l(["Refresh", "ធ្វើឱ្យស្រស់"])}
          </button>
          {selectedWarehouse && (
            <span className="order-sync-status">
              {loadError ? (
                <span className="text-danger">
                  {l([
                    "Offline — retrying",
                    "គ្មានការតភ្ជាប់ — កំពុងព្យាយាមម្តងទៀត",
                  ])}
                </span>
              ) : lastSync ? (
                l([
                  `Updated ${formatDate(lastSync, true).slice(-5)}`,
                  `ធ្វើឱ្យស្រស់ ${formatDate(lastSync, true).slice(-5)}`,
                ])
              ) : (
                l(["Connecting…", "កំពុងតភ្ជាប់…"])
              )}
            </span>
          )}
        </div>
      </div>

      {!selectedWarehouse ? (
        <div className="order-empty">
          <Icon name="receipt" size={30} />
          <h3>{l(["Choose a branch", "ជ្រើសសាខា"])}</h3>
          <p>
            {l([
              "Select the branch this screen is watching. New orders for that branch will alert and print an order slip here automatically.",
              "សូមជ្រើសសាខាដែលអេក្រង់នេះតាមដាន។ ការកម្មង់ថ្មីសម្រាប់សាខានោះនឹងរោទិ៍ និងបោះពុម្ពសន្លឹកកម្មង់នៅទីនេះដោយស្វ័យប្រវត្តិ។",
            ])}
          </p>
        </div>
      ) : (
        <>
          {arrived.length > 0 && (
            <div className="order-screen-alert" aria-hidden="true" />
          )}
          {arrived.length > 0 && (
            <div className="order-arrival-banner" role="alert">
              <div>
                <b>
                  <Icon name="alert" size={22} />{" "}
                  {l(["New order arrived!", "មានការកម្មង់ថ្មី!"])}
                  {arrived.length > 1 ? ` (${arrived.length})` : ""}
                </b>
                <p>
                  {arrived
                    .map(
                      (order) =>
                        `${order.reference}${order.customerName ? ` — ${order.customerName}` : ""}`,
                    )
                    .join(", ")}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-default btn-xs"
                onClick={() => setArrived([])}
              >
                {l(["Dismiss", "បិទ"])}
              </button>
            </div>
          )}
          {loadError && loadedOnce && (
            <p className="order-error-banner" role="status">
              {l([
                `Connection problem: ${loadError} Showing the last list while retrying.`,
                `បញ្ហាតភ្ជាប់៖ ${loadError} បង្ហាញបញ្ជីចុងក្រោយ ខណៈកំពុងព្យាយាមម្តងទៀត។`,
              ])}
            </p>
          )}
          {!loadedOnce && loading ? (
            <div className="order-empty">
              <p>{l(["Loading orders…", "កំពុងផ្ទុកការកម្មង់…"])}</p>
            </div>
          ) : !loadedOnce && loadError ? (
            <div className="order-empty">
              <Icon name="cloudOff" size={30} />
              <h3>{l(["Cannot load orders", "មិនអាចផ្ទុកការកម្មង់បានទេ"])}</h3>
              <p>{loadError}</p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void poll()}
              >
                {l(["Try again", "ព្យាយាមម្តងទៀត"])}
              </button>
            </div>
          ) : feedOrders.length === 0 ? (
            <div className="order-empty">
              <Icon name="receipt" size={30} />
              <h3>
                {l(["Waiting for new orders…", "កំពុងរង់ចាំការកម្មង់ថ្មី…"])}
              </h3>
              <p>
                {l([
                  `This screen checks ${branchName} every ${BOARD_POLL_MS / 1000} seconds.`,
                  `អេក្រង់នេះពិនិត្យ ${branchName} រៀងរាល់ ${BOARD_POLL_MS / 1000} វិនាទី។`,
                ])}
              </p>
            </div>
          ) : (
            <div className="order-tickets">
              {feedOrders.map((order) => {
                const action = busy[order.id];
                const checking = checkingPay === order.id;
                const fresh = arrivedIds.has(order.id);
                const itemsTotal = order.items.reduce(
                  (sum, line) =>
                    sum + toNumber(line.quantity) * toNumber(line.price),
                  0,
                );
                return (
                  <article
                    key={order.id}
                    className={`order-ticket status-${order.status}${fresh ? " arrived" : ""}`}
                  >
                    <header className="order-ticket-head">
                      <div className="order-ticket-title">
                        <b className="order-ref">{order.reference}</b>
                        <span className={`status-pill status-${order.status}`}>
                          {l(orderStatusLabel(order.status))}
                        </span>
                        {fresh && (
                          <span className="label label-danger">
                            {l(["NEW", "ថ្មី"])}
                          </span>
                        )}
                      </div>
                      <div className="order-ticket-time">
                        {formatDate(order.createdAt, true)}
                      </div>
                    </header>
                    <div className="order-ticket-meta">
                      <span>
                        <b>{l(["Customer", "អតិថិជន"])}:</b>{" "}
                        {order.customerName || order.customer || "—"}
                      </span>
                      <span>
                        <b>Order / ហាង:</b>{" "}
                        {l(orderChannelLabel(order.channel || "online"))}
                      </span>
                      {order.customerPhone && (
                        <span>
                          <b>{l(["Phone", "ទូរស័ព្ទ"])}:</b>{" "}
                          {order.customerPhone}
                        </span>
                      )}
                      {(order.deliveryAddress ||
                        order.houseNo ||
                        order.streetNo) && (
                        <span>
                          <b>{l(["Address", "អាសយដ្ឋាន"])}:</b>{" "}
                          {[
                            order.deliveryAddress,
                            order.houseNo
                              ? `${l(["House", "ផ្ទះលេខ"])} ${order.houseNo}`
                              : "",
                            order.streetNo
                              ? `${l(["Street", "ផ្លូវលេខ"])} ${order.streetNo}`
                              : "",
                          ]
                            .filter(Boolean)
                            .join(", ")}
                        </span>
                      )}
                      {order.note && (
                        <span>
                          <b>{l(["Note", "កំណត់ចំណាំ"])}:</b> {order.note}
                        </span>
                      )}
                      {order.createdBy && (
                        <span>
                          <b>{l(["Taken by", "អ្នកបញ្ចូល"])}:</b>{" "}
                          {order.createdBy}
                        </span>
                      )}
                      {order.slipPrintedAt && (
                        <span>
                          <b>{l(["Slip printed", "បានបោះពុម្ពសន្លឹក"])}:</b>{" "}
                          {formatDate(order.slipPrintedAt, true)}
                          {order.slipPrintedBy
                            ? ` (${order.slipPrintedBy})`
                            : ""}
                        </span>
                      )}
                    </div>
                    <table className="order-ticket-table">
                      <thead>
                        <tr>
                          <th>{l(["Item", "ទំនិញ"])}</th>
                          <th>{l(["Qty", "ចំនួន"])}</th>
                          <th>{l(["Price", "តម្លៃ"])}</th>
                          <th>{l(["Total", "សរុប"])}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {order.items.map((line, index) => (
                          <tr key={`${line.productId}-${index}`}>
                            <td>
                              {line.name || line.productId}
                              {line.unit ? ` (${line.unit})` : ""}
                              {line.note && (
                                <small className="order-ticket-item-note">
                                  {line.note}
                                </small>
                              )}
                            </td>
                            <td>{toNumber(line.quantity)}</td>
                            <td>{formatMoney(line.price)}</td>
                            <td>
                              {formatMoney(
                                toNumber(line.quantity) * toNumber(line.price),
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="order-ticket-totals">
                      <span>
                        {l(["Items total", "សរុបទំនិញ"])}:{" "}
                        {formatMoney(itemsTotal)}
                      </span>
                      {!!order.discount && (
                        <span>
                          {l(["Discount", "បញ្ចុះតម្លៃ"])}: -
                          {formatMoney(order.discount)}
                        </span>
                      )}
                      {!!order.orderTax && (
                        <span>
                          {t.orderTax}: {formatMoney(order.orderTax)}
                        </span>
                      )}
                      {!!order.shipping && (
                        <span>
                          {t.shipping}: {formatMoney(order.shipping)}
                        </span>
                      )}
                      <b className="order-ticket-grand">
                        {t.grandTotal}: {formatMoney(order.grandTotal)}{" "}
                        <small>({formatUsd(order.grandTotal, rate)})</small>
                      </b>
                    </div>
                    {order.warnings?.length > 0 && (
                      <div className="order-warning-box">
                        <b>{l(["Stock warning", "ប្រកាសស្តុក"])}</b>
                        {order.warnings.map((warning, index) => (
                          <p key={index}>• {warning}</p>
                        ))}
                      </div>
                    )}
                    <div className="order-ticket-actions">
                      {order.status === "new" && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          disabled={!!action}
                          onClick={() =>
                            void runAction(
                              order,
                              "accept",
                              () => acceptOnlineOrder(order.id),
                              l([
                                `Order ${order.reference} accepted`,
                                `បានទទួលការកម្មង់ ${order.reference}`,
                              ]),
                            )
                          }
                        >
                          <Icon name="check" size={14} />{" "}
                          {action === "accept"
                            ? l(["Accepting…", "កំពុងទទួល…"])
                            : l(["Accept order", "ទទួលការកម្មង់"])}
                        </button>
                      )}
                      {(order.status === "new" ||
                        order.status === "preparing") && (
                        <button
                          type="button"
                          className={
                            order.status === "preparing"
                              ? "btn btn-primary"
                              : "btn btn-default"
                          }
                          disabled={!!action}
                          onClick={() =>
                            void runAction(
                              order,
                              "ready",
                              () => readyOnlineOrder(order.id),
                              l([
                                `Order ${order.reference} marked ready`,
                                `ការកម្មង់ ${order.reference} រួចរាល់`,
                              ]),
                            )
                          }
                        >
                          <Icon name="truck" size={14} />{" "}
                          {action === "ready"
                            ? l(["Updating…", "កំពុងធ្វើបច្ចុប្បន្នភាព…"])
                            : l(["Mark ready", "សម្គាល់ថារួចរាល់"])}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-default"
                        onClick={() => enqueueSlip(order)}
                      >
                        <Icon name="print" size={14} />{" "}
                        {order.slipPrintedAt
                          ? l(["Reprint slip", "បោះពុម្ពសន្លឹកម្តងទៀត"])
                          : l(["Print slip", "បោះពុម្ពសន្លឹកកម្មង់"])}
                      </button>
                      {canTakePayment ? (
                        <button
                          type="button"
                          className="btn btn-success"
                          disabled={checking || paying || !!action}
                          onClick={() => void startPayment(order)}
                        >
                          <Icon name="money" size={14} />{" "}
                          {checking
                            ? l(["Checking register…", "កំពុងពិនិត្យបញ្ជរ…"])
                            : l(["Confirm payment", "បញ្ជាក់ការទូទាត់"])}
                        </button>
                      ) : (
                        <span className="help-note">
                          {l([
                            "POS permission is required to confirm payment.",
                            "ត្រូវមានសិទ្ធិ POS ដើម្បីបញ្ជាក់ការទូទាត់។",
                          ])}
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn btn-default order-cancel-btn"
                        disabled={!!action}
                        onClick={() => {
                          setCancelReason("");
                          setCancelTarget(order);
                        }}
                      >
                        <Icon name="x" size={14} /> {l(["Cancel", "បោះបង់"])}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {slipQueue.length > 0 && (
        <OrderSlip
          key={slipQueue[0].order.id}
          order={slipQueue[0].order}
          autoPrint
          silentPrintOnly={slipQueue[0].auto}
          onAgentPrintFailed={
            slipQueue[0].auto ? handleAutoPrintFailed : undefined
          }
          onClose={() => setSlipQueue((old) => old.slice(1))}
        />
      )}

      {cancelTarget && (
        <Modal
          open
          size="sm"
          title={l([
            `Cancel order ${cancelTarget.reference}?`,
            `បោះបង់ការកម្មង់ ${cancelTarget.reference}?`,
          ])}
          onClose={() => {
            setCancelTarget(null);
            setCancelReason("");
          }}
          onSubmit={() => {
            if (busyRef.current.has(cancelTarget.id)) return;
            void confirmCancel();
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-default"
                onClick={() => {
                  setCancelTarget(null);
                  setCancelReason("");
                }}
              >
                {l(["Keep order", "រក្សាទុក"])}
              </button>
              <button type="submit" className="btn btn-danger">
                {l(["Cancel order", "បោះបង់ការកម្មង់"])}
              </button>
            </>
          }
        >
          <label className="field">
            <span className="field-label">
              {l(["Reason (optional)", "មូលហេតុ (ស្រេចចិត្ត)"])}
            </span>
            <textarea
              className="form-control"
              rows={3}
              maxLength={255}
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
            />
          </label>
        </Modal>
      )}

      {quickRegister && (
        <QuickRegisterModal
          order={quickRegister}
          warehouseName={
            quickRegister.warehouse ||
            String(
              warehouses.find(
                (row) => String(row.id) === String(quickRegister.warehouseId),
              )?.name ?? "",
            )
          }
          rate={rate}
          onCancel={() => setQuickRegister(null)}
          onOpened={() => void afterRegisterOpened(quickRegister)}
        />
      )}

      {payOrder && (
        <PaymentModal
          open
          allowCredit={false}
          title={l(["Confirm Payment", "បញ្ជាក់ការទូទាត់"])}
          submitLabel={l(["Confirm Payment", "បញ្ជាក់ការទូទាត់"])}
          payable={payOrder.grandTotal}
          itemCount={payOrder.items.length}
          rate={rate}
          defaultBranch={
            [payOrder.branch, payOrder.warehouse].filter(Boolean).join(" · ") ||
            payOrder.warehouse ||
            ""
          }
          onClose={() => {
            if (!paying && !payingRef.current) setPayOrder(null);
          }}
          onSubmit={(payment) => void submitPayment(payOrder, payment)}
        />
      )}

      {paidReceipt &&
        (() => {
          const sale = paidReceipt.sale;
          const order = paidReceipt.order;
          const warehouseRow = warehouses.find(
            (row) => String(row.id) === String(order.warehouseId),
          );
          const branchRow =
            shopBranchForWarehouse(warehouseRow, branches) ??
            branches.find(
              (row) => String(row.name) === String(order.branch ?? ""),
            );
          const info = branchReceipt(branchRow);
          const items: LineItem[] = (sale.items ?? []).map((item) => ({
            productId: String(item.productId ?? ""),
            code: String(item.code ?? ""),
            name: String(item.name ?? ""),
            unit: String(item.unit ?? ""),
            quantity: toNumber(item.quantity),
            price: toNumber(item.price),
          }));
          const payments: DataPayment[] = (sale.payments ?? []).map(
            (payment, index) => ({
              id: String(payment.id ?? index),
              date: String(sale.date ?? ""),
              reference: String(sale.reference ?? ""),
              method: String(payment.method ?? ""),
              amount: toNumber(
                payment.amount ??
                  payment.tenderedRiel ??
                  payment.tenderedUsd ??
                  0,
              ),
              createdBy: String(sale.createdBy ?? ""),
            }),
          );
          return (
            <Receipt
              title={l(["Receipt", "បង្កាន់ដៃ"])}
              onClose={() => setPaidReceipt(null)}
              autoPrint
              usePrintAgent
              logo={info.logo || logo}
              siteName={info.name || String(system.siteName || "CHORONAI")}
              address={info.address}
              phone={info.phone}
              vat={info.vat}
              footer={info.footer}
              cashier={String(
                sale.createdBy || session?.name || session?.username || "",
              )}
              rate={rate}
              record={{
                date: String(
                  sale.date ?? order.completedAt ?? new Date().toISOString(),
                ),
                reference: String(sale.reference ?? ""),
                items,
                total: toNumber(sale.total),
                discount: toNumber(sale.discount),
                orderTax: toNumber(sale.orderTax),
                shipping: toNumber(sale.shipping),
                grandTotal: toNumber(sale.grandTotal),
                paid: toNumber(sale.paid),
                roundCash: sale.roundCash,
                tendered:
                  sale.tendered != null ? toNumber(sale.tendered) : undefined,
                changeDue:
                  sale.changeDue != null ? toNumber(sale.changeDue) : undefined,
                paymentMethod: sale.paymentMethod,
                payments: payments.length ? payments : undefined,
                customer: order.customerName || sale.customer || undefined,
              }}
            />
          );
        })()}
    </div>
  );
}

function QuickRegisterModal({
  order,
  warehouseName,
  rate,
  onCancel,
  onOpened,
}: {
  order: OnlineOrder;
  warehouseName: string;
  rate: number;
  onCancel: () => void;
  onOpened: () => void;
}) {
  const { l } = useLanguage();
  const [usd, setUsd] = useState<number | "">("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const total = Math.round(toNumber(usd) * rate);
  const submit = async () => {
    if (savingRef.current) return;
    if (usd === "" || !Number.isFinite(Number(usd)) || Number(usd) < 0) {
      notify(
        l([
          "Enter the cash in hand in US dollars.",
          "សូមបញ្ចូលសាច់ប្រាក់ក្នុងដៃជាដុល្លារ។",
        ]),
        "error",
      );
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const created = await openRegister({
        warehouseId: order.warehouseId,
        cashInHand: total,
        openNote: note.trim() || undefined,
      });
      // POS reads the local registers collection; without this the till still
      // asks to open a register and its save is refused as a second open one.
      putServerRows("registers", [created as Row]);
      notify(l(["Register opened", "បានបើកបញ្ជរ"]));
      onOpened();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // A register is already open: the caller re-checks where it is.
        onOpened();
      } else {
        notify(errorMessage(error), "error");
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      size="sm"
      title={l(["Open Register to Take Payment", "បើកបញ្ជរដើម្បីទទួលប្រាក់"])}
      intro={l([
        `Count the cash in the drawer at ${warehouseName || order.warehouse || "this branch"} before taking payment for order ${order.reference}.`,
        `សូមរាប់សាច់ប្រាក់ក្នុងថតនៅ ${warehouseName || order.warehouse || "សាខានេះ"} មុននឹងទទួលប្រាក់សម្រាប់ការកម្មង់ ${order.reference}។`,
      ])}
      onClose={onCancel}
      onSubmit={() => void submit()}
      footer={
        <>
          <button
            type="button"
            className="btn btn-default"
            disabled={saving}
            onClick={onCancel}
          >
            {l(["Back", "ត្រឡប់ក្រោយ"])}
          </button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Icon name="check" size={15} />{" "}
            {saving
              ? l(["Opening…", "កំពុងបើក…"])
              : l(["Open Register", "បើកបញ្ជរ"])}
          </button>
        </>
      }
    >
      <div className="register-form">
        <label className="field">
          <span className="field-label">{l(["Warehouse", "ឃ្លាំង"])}</span>
          <input
            className="form-control"
            readOnly
            value={warehouseName || order.warehouse || ""}
          />
        </label>
        <label className="field">
          <span className="field-label">
            {l(["Cash in hand (US dollar)", "សាច់ប្រាក់ក្នុងដៃ (ដុល្លារ)"])} *
          </span>
          <input
            className="form-control"
            type="number"
            min="0"
            step="any"
            required
            autoFocus
            value={usd}
            onChange={(event) =>
              setUsd(event.target.value === "" ? "" : +event.target.value)
            }
          />
        </label>
        <p className="register-total">
          {l(["Total cash in hand", "សាច់ប្រាក់សរុប"])}:{" "}
          <b>{formatMoney(total)}</b>
        </p>
        <label className="field">
          <span className="field-label">{l(["Note", "កំណត់ចំណាំ"])}</span>
          <textarea
            className="form-control"
            rows={2}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
      </div>
    </Modal>
  );
}
