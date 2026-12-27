import { toNumber } from "@/lib/format";

/** One way the customer pays (Add More Payments adds rows). */
export type PayRow = { method: string; riel: number; usd: number };

/** Part of the sale paid by one method, in riel. */
export type PaymentPart = { method: string; amount: number };

/** Riel in dollars, rounded to the nearest cent (55,000 at 4,100 → 13.41). */
export const toUsd = (riel: number, rate: number) =>
  riel > 0 ? Math.round((riel / rate) * 100) / 100 : 0;

/** Everything the payment rows add up to, in riel. */
export const payingTotal = (rows: PayRow[], rate: number) =>
  rows.reduce(
    (sum, row) => sum + toNumber(row.riel) + toNumber(row.usd) * rate,
    0,
  );

/**
 * Dollars only come in cents: when a dollar amount is within one cent of the
 * riel total, that cent rounding (14,000 ៛ → $3.41) settles the total.
 */
export const withinCent = (
  rows: PayRow[],
  paying: number,
  due: number,
  rate: number,
) =>
  rows.some((row) => toNumber(row.usd) > 0) &&
  Math.abs(paying - due) < rate / 100;

/**
 * Applies what was handed over to the sale: the rows in order, each up to
 * what is still owed, with any change taken from the cash rows.
 */
export function splitPayment(
  rows: PayRow[],
  rate: number,
  payable: number,
  settleWithinCent = false,
): PaymentPart[] {
  const value = (row: PayRow) => toNumber(row.riel) + toNumber(row.usd) * rate;
  let owed = payable;
  const parts: PaymentPart[] = [];
  // Non-cash first: card and bank payments are exact, cash gives change.
  const ordered = [
    ...rows.filter((row) => row.method !== "Cash"),
    ...rows.filter((row) => row.method === "Cash"),
  ];
  for (const row of ordered) {
    // Stored amounts are whole riel: a dollar row at 4,150 gives decimals.
    const amount = Math.round(Math.min(value(row), owed));
    if (amount <= 0) continue;
    owed -= amount;
    const same = parts.find((part) => part.method === row.method);
    if (same) same.amount += amount;
    else parts.push({ method: row.method, amount });
  }
  if (settleWithinCent && parts.length) {
    // The sub-cent difference belongs to the last part, so the parts add up
    // to the exact amount the sale charges.
    const sum = parts.reduce((total, part) => total + part.amount, 0);
    parts[parts.length - 1].amount += Math.round(payable - sum);
  }
  return parts;
}
