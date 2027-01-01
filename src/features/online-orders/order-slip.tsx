"use client";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons";
import { Modal } from "@/components/ui/modal";
import { useCollection } from "@/data/collections";
import { branchReceipt } from "@/features/pos/branch-receipt";
import { shopBranchForWarehouse } from "@/features/settings/branch-tree";
import { useSettings } from "@/features/settings/store";
import { useLanguage, type Label } from "@/i18n";
import {
  displayCurrency,
  formatMoney,
  formatNumber,
  formatUsd,
  toNumber,
} from "@/lib/format";
import { printElementViaAgent } from "@/lib/print-agent";
import { notify } from "@/lib/toast";
import type { OnlineOrder } from "./api";
import { orderStatusLabel } from "./labels";

const pad2 = (value: number) => String(value).padStart(2, "0");

/** formatMoney puts the sign inside the currency prefix, so keep it outside. */
const signedMoney = (value: number) =>
  `${value < 0 ? "-" : ""}${formatMoney(Math.abs(value))}`;

// Print preview can snapshot before a face used only by the print layout is
// ready, and a missing Noto Sans Khmer falls back to a local font whose Latin
// glyphs look italic/serif. Load every face the slip prints with first.
const PRINT_FONTS = [
  '400 13px "Noto Sans Khmer"',
  '500 13px "Noto Sans Khmer"',
  '700 13px "Noto Sans Khmer"',
  '400 13px "Inter"',
  '500 13px "Inter"',
  '600 13px "Inter"',
  '700 13px "Inter"',
];
const PRINT_SAMPLE = "កខគឃចឆ ABC abc 0123 ៛$.,—";

// Wait for the print faces, then let the browser print on the printer's own
// paper. Chrome ignores a CSS page height when choosing thermal roll media
// (it centers or scales the logical page instead), so the page setup lives in
// CSS as margin 0 on the printer's default roll size.
function printWithFonts() {
  const fonts = document.fonts;
  const loads = fonts?.load
    ? Promise.all(
        PRINT_FONTS.map((font) => fonts.load(font, PRINT_SAMPLE)),
      ).catch(() => [])
    : Promise.resolve();
  const ready = Promise.all([loads, fonts?.ready ?? Promise.resolve()]);
  const cap = new Promise<void>((resolve) => window.setTimeout(resolve, 2000));
  void Promise.race([ready, cap]).then(() => {
    window.print();
  });
}

/**
 * The rules are drawn as short segments instead of a dashed border: the print
 * agent paints the slip onto a canvas, and the canvas bridge only knows solid
 * borders, so a dashed CSS rule would print as one unbroken line.
 */
function SlipRule({ fine = false }: { fine?: boolean }) {
  return (
    <div
      className={fine ? "slip-rule is-fine" : "slip-rule"}
      aria-hidden="true"
    >
      {Array.from({ length: 26 }, (_, index) => (
        <i key={index} />
      ))}
    </div>
  );
}

/**
 * 80 mm order form ("លិខិតបញ្ជាទិញ") for the branch, printed before the
 * customer pays. One auto-printed column: the order key and the customer on
 * top, the items with their weights, then the amount due and its Khmer
 * equivalent.
 */
export function OrderSlip({
  order,
  onClose,
  autoPrint = false,
  silentPrintOnly = false,
  onAgentPrintFailed,
}: {
  order: OnlineOrder;
  onClose: () => void;
  autoPrint?: boolean;
  silentPrintOnly?: boolean;
  onAgentPrintFailed?: (order: OnlineOrder) => void;
}) {
  const { l, t } = useLanguage();
  const [system] = useSettings("system");
  const warehouses = useCollection("warehouses").rows;
  const branches = useCollection("branches").rows;
  const currencies = useCollection("currencies").rows;
  const rate =
    toNumber(currencies.find((row) => row.code === "USD")?.rate) || 4100;
  const riel = (value: number) => `${formatNumber(Math.round(value))} ៛`;
  const warehouseRow = warehouses.find(
    (row) =>
      String(row.id) === String(order.warehouseId) ||
      (order.warehouse && String(row.name) === String(order.warehouse)),
  );
  const branchRow =
    shopBranchForWarehouse(warehouseRow, branches) ??
    branches.find((row) => String(row.name) === String(order.branch ?? ""));
  const info = branchReceipt(branchRow);
  const nameKm = String(branchRow?.nameKm ?? "").trim();
  const nameEn = String(branchRow?.name ?? "").trim();
  const siteName =
    info.name ||
    String(order.branch || order.warehouse || system.siteName || "CHORONAI");
  // The photo layout leads with the Latin name and keeps the Khmer one under
  // it; a branch with a single name prints that name once.
  const headName = nameEn || siteName;
  const subName = nameKm && nameKm !== nameEn ? nameKm : "";

  const slipRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  const agentFailedRef = useRef(onAgentPrintFailed);
  useEffect(() => {
    agentFailedRef.current = onAgentPrintFailed;
  }, [onAgentPrintFailed]);
  const print = useCallback(() => {
    printWithFonts();
  }, []);
  useEffect(() => {
    let cancelled = false;
    const done = () => {
      closeRef.current();
    };
    window.addEventListener("afterprint", done);
    const timer = autoPrint
      ? window.setTimeout(() => {
          const el = slipRef.current;
          void (el ? printElementViaAgent(el) : Promise.resolve(false)).then(
            (ok) => {
              if (cancelled) return;
              if (ok) closeRef.current();
              else {
                agentFailedRef.current?.(order);
                if (silentPrintOnly) {
                  notify(
                    l([
                      "Print Agent failed to print this slip.",
                      "Print Agent បោះពុម្ពសន្លឹកនេះមិនជោគជ័យទេ។",
                    ]),
                    "error",
                  );
                  closeRef.current();
                } else printWithFonts();
              }
            },
          );
        }, 300)
      : undefined;
    return () => {
      cancelled = true;
      window.removeEventListener("afterprint", done);
      window.clearTimeout(timer);
    };
  }, [autoPrint, l, silentPrintOnly]);

  // The paper length is what the roll gets, so it is read off the laid-out
  // slip instead of counted from the lines. Printing it adds its own line, so
  // the measurement settles on the second pass, with the footer included.
  const [lengthMm, setLengthMm] = useState(0);
  useLayoutEffect(() => {
    const el = slipRef.current;
    if (!el) return;
    const next = Math.round((el.offsetHeight * 25.4) / 96);
    if (next !== lengthMm) setLengthMm(next);
  }, [lengthMm]);

  const itemsTotal = order.items.reduce(
    (sum, line) => sum + Number(line.quantity) * Number(line.price),
    0,
  );
  const customer = order.customerName || order.customer || "";
  const warnings = Array.isArray(order.warnings) ? order.warnings : [];

  const created = order.createdAt ? new Date(order.createdAt) : null;
  const validCreated =
    created && !Number.isNaN(created.getTime()) ? created : null;
  const dateText = validCreated
    ? `${pad2(validCreated.getDate())}/${pad2(validCreated.getMonth() + 1)}/${validCreated.getFullYear()}`
    : "—";
  const clock = (value?: string | null) => {
    if (!value) return "";
    const at = new Date(value);
    return Number.isNaN(at.getTime())
      ? ""
      : `${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`;
  };
  const metaRows: [Label, string][] = [
    [["Order No.", "លេខបញ្ជា"], order.reference],
    [["Date", "កាលបរិច្ឆេទ"], dateText],
    [["Order time", "ម៉ោងធ្វើបញ្ជា"], clock(order.createdAt)],
    [["Taken by", "អ្នកទំលាក់"], order.createdBy || ""],
    [["Status", "ស្ថានភាព"], l(orderStatusLabel(order.status))],
    [["Name", "ឈ្មោះ"], customer],
    [["Phone", "ទូរស័ព្ទ"], order.customerPhone || ""],
    [["Location", "ទីតាំង"], order.deliveryAddress || ""],
    [
      ["House / Street", "លេខផ្ទះ / លេខផ្លូវ"],
      [order.houseNo, order.streetNo].filter(Boolean).join(" · "),
    ],
  ];
  const meta = metaRows.filter(([, value]) => value);
  const adjustmentRows: [Label, number][] = [
    [[t.subtotal, t.subtotal], itemsTotal],
    [["Discount", "បញ្ចុះតម្លៃ"], -toNumber(order.discount)],
    [[t.orderTax, t.orderTax], toNumber(order.orderTax)],
    [[t.shipping, t.shipping], toNumber(order.shipping)],
  ];
  const adjustments = adjustmentRows.filter(([, value]) => value !== 0);

  const grand = toNumber(order.grandTotal);
  const inUsd = displayCurrency().code === "USD";
  const mainAmount = inUsd ? formatUsd(grand, rate) : riel(grand);
  const otherAmount = inUsd ? riel(grand) : formatUsd(grand, rate);
  const otherLabel: Label = inUsd
    ? ["KHR equivalent", "សមមូលប្រាក់ខ្មែរ"]
    : ["USD equivalent", "សមមូលប្រាក់ដុល្លារ"];

  const slip = (
    <div ref={slipRef} className="receipt print-area order-slip slip-sheet">
      <div className="slip-head">
        <b>{headName}</b>
        {subName && <span>{subName}</span>}
        <small>
          {l(["ORDER FORM · 80MM SLIP", "លិខិតបញ្ជាទិញ · សន្លឹក 80mm"])}
        </small>
        {(info.phone || info.vat) && (
          <small>
            {[
              info.phone && `Tel: ${info.phone}`,
              info.vat && `VAT: ${info.vat}`,
            ]
              .filter(Boolean)
              .join("  ·  ")}
          </small>
        )}
      </div>
      <SlipRule />
      <div className="slip-meta">
        {meta.map(([label, value]) => (
          <p key={label[0]}>
            <span>{l(label)}</span>
            <b>{value}</b>
          </p>
        ))}
      </div>
      <SlipRule />
      <table className="slip-items">
        <thead>
          <tr className="receipt-cols">
            <th>Nº</th>
            <th>{l(["Description", "ការពិពណ៌នា"])}</th>
            <th className="num">{l(["Qty", "ចំនួន"])}</th>
            <th className="num">{l(["Price", "តម្លៃ"])}</th>
            <th className="num">{l(["Total", "សរុប"])}</th>
          </tr>
        </thead>
        <tbody>
          {order.items.map((line, index) => (
            <tr key={`${line.productId}-${index}`}>
              <td>{index + 1}/</td>
              <td>
                {line.name || line.productId}
                {line.note && (
                  <small className="slip-item-note">{line.note}</small>
                )}
              </td>
              <td className="num">
                {formatNumber(Number(line.quantity), 3)}
                {line.unit && <small>{line.unit}</small>}
              </td>
              <td className="num">{formatMoney(line.price)}</td>
              <td className="num">
                {formatMoney(Number(line.quantity) * Number(line.price))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {order.note && (
        <div className="slip-note">
          <b>{l(["Note", "ចំណាំ"])}: </b>
          <span>{order.note}</span>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="slip-note">
          <b>{l(["Stock warning", "ប្រកាសស្តុក"])}: </b>
          <span>{warnings.join(" · ")}</span>
        </div>
      )}
      {adjustments.length > 0 && (
        <div className="slip-meta slip-adjust">
          {adjustments.map(([label, value]) => (
            <p key={label[0]}>
              <span>{l(label)}</span>
              <b>{signedMoney(value)}</b>
            </p>
          ))}
        </div>
      )}
      <SlipRule />
      <div className="slip-total">
        <span>
          {l(["Total due", "សរុបត្រូវបង់"])} ({inUsd ? "USD" : "KHR"}):
        </span>
        <b>{mainAmount}</b>
      </div>
      <div className="slip-equiv">
        <span>{l(otherLabel)}:</span>
        <b>{otherAmount}</b>
      </div>
      <SlipRule fine />
      <p className="slip-foot">
        {order.reference}
        {lengthMm > 0 && ` · ${l(["length", "ប្រវែងសរុប"])} ${lengthMm}mm`}
      </p>
      <p className="slip-thanks">
        {l(["Thank you! Fast delivery", "សូមអរគុណ! ដឹកជញ្ជូនឆាប់រហ័ស"])}
      </p>
      <p className="receipt-thanks">
        {l([
          "Order form — payment not collected yet",
          "លិខិតបញ្ជាទិញ — មិនទាន់បានបង់ប្រាក់នៅឡើយទេ",
        ])}
      </p>
    </div>
  );

  // The printed slip always comes from this off-screen holder: it sits
  // outside any <dialog>, so the receipt page rules apply to it (a dialog is in
  // the top layer), and auto-printed slips go straight to the printer without
  // a preview dialog.
  const printPortal =
    typeof document === "undefined"
      ? null
      : createPortal(
          <div className="order-slip-auto">{slip}</div>,
          document.body,
        );

  if (autoPrint) return printPortal;

  return (
    <>
      <Modal
        open
        size="sm"
        title={l(["Order Form", "លិខិតបញ្ជាទិញ"])}
        onClose={onClose}
        footer={
          <>
            <button type="button" className="btn btn-default" onClick={onClose}>
              {t.close}
            </button>
            <button type="button" className="btn btn-primary" onClick={print}>
              <Icon name="print" size={14} /> {t.print}
            </button>
          </>
        }
      >
        {slip}
      </Modal>
      {printPortal}
    </>
  );
}
