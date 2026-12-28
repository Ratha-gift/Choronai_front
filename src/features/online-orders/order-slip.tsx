"use client";
import { useCallback, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons";
import { Modal } from "@/components/ui/modal";
import { useCollection } from "@/data/collections";
import { branchReceipt } from "@/features/pos/branch-receipt";
import { shopBranchForWarehouse } from "@/features/settings/branch-tree";
import { useSettings } from "@/features/settings/store";
import { useLanguage, type Label } from "@/i18n";
import {
  formatDate,
  formatMoney,
  formatNumber,
  formatUsd,
  toNumber,
} from "@/lib/format";
import type { OnlineOrder } from "./api";
import { ORDER_CHANNELS, orderStatusLabel } from "./labels";

const pad2 = (value: number) => String(value).padStart(2, "0");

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
const PAGE_STYLE_ID = "order-slip-page";

const removePageStyle = () => {
  document.getElementById(PAGE_STYLE_ID)?.remove();
};

const setPageHeight = (heightMm: number) => {
  removePageStyle();
  const style = document.createElement("style");
  style.id = PAGE_STYLE_ID;
  style.textContent =
    `@page { size: 80mm ${heightMm}mm; margin: 0; }\n` +
    `@page receipt { size: 80mm ${heightMm}mm; margin: 0; }`;
  document.head.appendChild(style);
};

// Base + print rules from every loaded sheet, with the @media print wrappers
// removed, so a hidden iframe lays the slip out exactly as the printer will.
function printLayoutCss() {
  let out = "";
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSMediaRule) {
        if (/\bprint\b/i.test(rule.media.mediaText)) {
          for (const inner of Array.from(rule.cssRules)) {
            out += `${inner.cssText}\n`;
          }
        }
      } else if (!(rule instanceof CSSImportRule)) {
        out += `${rule.cssText}\n`;
      }
    }
  }
  return out;
}

// An 80 mm slip on a roll printer should feed only as much paper as it uses.
// Measure the print layout in an off-screen iframe and shrink the page box to
// match; falls back to the 297 mm named page when measuring is unavailable.
async function measurePrintHeightMm(slip: HTMLElement): Promise<number | null> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:80mm;height:2000px;border:0;visibility:hidden;";
  try {
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    if (!doc) return null;
    doc.open();
    doc.write(
      `<!doctype html><html><head><meta charset="utf-8"><base href="${location.origin}/"><style>${printLayoutCss()}\nhtml,body{margin:0!important;padding:0!important;background:#fff!important;overflow:hidden!important;}</style></head><body></body></html>`,
    );
    doc.close();
    const clone = slip.cloneNode(true) as HTMLElement;
    doc.body.appendChild(clone);
    const fonts = (doc as Document & { fonts?: FontFaceSet }).fonts;
    if (fonts?.load) {
      await Promise.race([
        Promise.all(
          PRINT_FONTS.map((font) => fonts.load(font, PRINT_SAMPLE)),
        ).catch(() => []),
        new Promise<void>((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const height = clone.getBoundingClientRect().height;
    if (!height) return null;
    return Math.ceil((height * 25.4) / 96) + 2;
  } catch {
    return null;
  } finally {
    frame.remove();
  }
}

function printWithFonts(holder: HTMLElement | null) {
  const fonts = document.fonts;
  const loads = fonts?.load
    ? Promise.all(
        PRINT_FONTS.map((font) => fonts.load(font, PRINT_SAMPLE)),
      ).catch(() => [])
    : Promise.resolve();
  const ready = Promise.all([loads, fonts?.ready ?? Promise.resolve()]);
  const cap = new Promise<void>((resolve) => window.setTimeout(resolve, 2000));
  void Promise.race([ready, cap]).then(async () => {
    const slip = holder?.querySelector<HTMLElement>(".receipt") ?? null;
    if (slip) {
      const heightMm = await measurePrintHeightMm(slip);
      if (heightMm) setPageHeight(heightMm);
    }
    window.print();
  });
}

/**
 * 80 mm order form ("លិខិតបញ្ជាទិញ") for the branch, printed before the
 * customer pays. Follows the layout of the shop's old paper order form.
 */
export function OrderSlip({
  order,
  onClose,
  autoPrint = false,
}: {
  order: OnlineOrder;
  onClose: () => void;
  autoPrint?: boolean;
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
  const siteName =
    info.name ||
    String(order.branch || order.warehouse || system.siteName || "CHORONAI");

  const closeRef = useRef(onClose);
  const holderRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  const print = useCallback(() => {
    void printWithFonts(holderRef.current);
  }, []);
  useEffect(() => {
    const done = () => {
      removePageStyle();
      closeRef.current();
    };
    window.addEventListener("afterprint", done);
    const timer = autoPrint
      ? window.setTimeout(() => void printWithFonts(holderRef.current), 300)
      : undefined;
    return () => {
      window.removeEventListener("afterprint", done);
      window.clearTimeout(timer);
      removePageStyle();
    };
  }, [autoPrint]);

  const itemsTotal = order.items.reduce(
    (sum, line) => sum + Number(line.quantity) * Number(line.price),
    0,
  );
  const customer = order.customerName || order.customer || "";
  const warnings = Array.isArray(order.warnings) ? order.warnings : [];
  const channel = String(order.channel || "online");

  const created = order.createdAt ? new Date(order.createdAt) : null;
  const validCreated =
    created && !Number.isNaN(created.getTime()) ? created : null;
  const dateLine = validCreated
    ? l([
        `${pad2(validCreated.getDate())}/${pad2(validCreated.getMonth() + 1)}/${validCreated.getFullYear()}`,
        `${pad2(validCreated.getDate())} ខែ ${pad2(validCreated.getMonth() + 1)} ឆ្នាំ ${validCreated.getFullYear()}`,
      ])
    : "—";
  const clock = (value?: string | null) =>
    value ? formatDate(value, true).slice(-5) : "";
  const times: [Label, string][] = [
    [["Receive time", "ម៉ោងទទួល"], clock(order.createdAt)],
    [["Forward time", "ម៉ោងបញ្ជូនបន្ត"], clock(order.acceptedAt)],
    [["Dispatch time", "ម៉ោងដឹកចេញ"], clock(order.readyAt)],
    [["Arrival time", "ម៉ោងដឹកដល់"], clock(order.completedAt)],
  ];
  const staff: [Label, string][] = [
    [["Order taker", "អ្នកទំលាក់"], order.createdBy || ""],
    [["Receiver", "អ្នកទទួល"], order.acceptedBy || ""],
    [["Cashier", "អ្នកគិតលុយ"], order.completedBy || ""],
    [["Driver", "អ្នកដឹក"], ""],
    [["Cutter", "អ្នកហាន់"], ""],
  ];

  const slip = (
    <div className="receipt print-area order-slip order-form">
      <div className="receipt-head">
        <b>{siteName}</b>
        {info.address && <span>{info.address}</span>}
        {info.phone && <span>Tel: {info.phone}</span>}
        {info.vat && <span>VAT: {info.vat}</span>}
      </div>
      <h2 className="order-form-title">{l(["ORDER FORM", "លិខិតបញ្ជាទិញ"])}</h2>
      <p className="order-form-ref">
        <span>{t.referenceNo}:</span>
        <b>{order.reference}</b>
        <span>· {l(orderStatusLabel(order.status))}</span>
      </p>
      <div className="order-form-fields">
        <p>
          <span>{l(["Date", "ថ្ងៃទី"])}</span>
          <b>{dateLine}</b>
        </p>
        <p>
          <span>{l(["Name", "ឈ្មោះ"])}</span>
          <b>{customer}</b>
        </p>
        <p>
          <span>{l(["Phone", "លេខទូរស័ព្ទ"])}</span>
          <b>{order.customerPhone || ""}</b>
        </p>
        <p className="order-form-channel">
          <span>Order / ហាង</span>
          <span className="order-form-channel-opts">
            {ORDER_CHANNELS.map((item) => (
              <b
                key={item.value}
                className={channel === item.value ? "on" : ""}
              >
                {channel === item.value ? "☑" : "☐"} {l(item.label)}
              </b>
            ))}
          </span>
        </p>
        <p>
          <span>{l(["Location", "ទីតាំង"])}</span>
          <b>{order.deliveryAddress || ""}</b>
        </p>
        <p>
          <span>{l(["House No.", "លេខផ្ទះ"])}</span>
          <b>{order.houseNo || ""}</b>
        </p>
        <p>
          <span>{l(["Street No.", "លេខផ្លូវ"])}</span>
          <b>{order.streetNo || ""}</b>
        </p>
        {order.note && (
          <p>
            <span>{l(["Note", "កំណត់ចំណាំ"])}</span>
            <b>{order.note}</b>
          </p>
        )}
      </div>
      <table>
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
                  <small className="order-form-item-note">{line.note}</small>
                )}
              </td>
              <td className="num">
                {formatNumber(line.quantity, 3)}
                {line.unit && <small>{line.unit}</small>}
              </td>
              <td className="num">{formatMoney(line.price)}</td>
              <td className="num">
                {formatMoney(Number(line.quantity) * Number(line.price))}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <td colSpan={4}>{t.subtotal}</td>
            <td className="num">{formatMoney(itemsTotal)}</td>
          </tr>
          {!!order.discount && (
            <tr>
              <td colSpan={4}>{l(["Discount", "បញ្ចុះតម្លៃ"])}</td>
              <td className="num">-{formatMoney(order.discount)}</td>
            </tr>
          )}
          {!!order.orderTax && (
            <tr>
              <td colSpan={4}>{t.orderTax}</td>
              <td className="num">{formatMoney(order.orderTax)}</td>
            </tr>
          )}
          {!!order.shipping && (
            <tr>
              <td colSpan={4}>{t.shipping}</td>
              <td className="num">{formatMoney(order.shipping)}</td>
            </tr>
          )}
          <tr className="strong grand">
            <td colSpan={4}>{t.grandTotal} (USD)</td>
            <td className="num">
              <b className="receipt-grand">
                {formatUsd(order.grandTotal, rate)}
              </b>
            </td>
          </tr>
          <tr className="strong grand">
            <td colSpan={4}>{t.grandTotal} (KHR)</td>
            <td className="num">
              <b className="receipt-grand">{riel(order.grandTotal)}</b>
            </td>
          </tr>
        </tfoot>
      </table>
      {warnings.length > 0 && (
        <div className="order-slip-warnings">
          <b>{l(["Stock warning", "ប្រកាសស្តុក"])}</b>
          {warnings.map((warning, index) => (
            <p key={index}>• {warning}</p>
          ))}
        </div>
      )}
      <div className="order-form-times">
        {times.map(([label, value]) => (
          <p key={label[0]}>
            <span>{l(label)}</span>
            <b>{value}</b>
          </p>
        ))}
      </div>
      <div className="order-form-staff">
        {staff.map(([label, value]) => (
          <p key={label[0]}>
            <span>{l(label)}</span>
            <b>{value}</b>
          </p>
        ))}
      </div>
      <p className="receipt-thanks">
        {l([
          "Order form — payment not collected yet",
          "លិខិតបញ្ជាទិញ — មិនទាន់បានបង់ប្រាក់នៅឡើយទេ",
        ])}
      </p>
    </div>
  );

  // The printed slip always comes from this off-screen holder: it sits
  // outside any <dialog>, so the 80 mm named page applies (a dialog is in the
  // top layer and Chrome ignores its named page), and auto-printed slips go
  // straight to the printer without a preview dialog.
  const printPortal =
    typeof document === "undefined"
      ? null
      : createPortal(
          <div className="order-slip-auto" ref={holderRef}>
            {slip}
          </div>,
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
