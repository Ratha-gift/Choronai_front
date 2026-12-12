// Weight labels printed by a label scale (Rongta RLS1000/1100 and similar).
// The code is: prefix + PLU + weight, plus an EAN-13 check digit when the
// total is 12 digits. The POS turns the PLU into a product and the weight
// into the line quantity.

export type ScaleRule = {
  enabled: boolean;
  prefix: string;
  pluDigits: number;
  weightDigits: number;
  /** 3 = the weight is in grams, 2 = in hundredths. */
  weightDecimals: number;
};

const clampDigits = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, Math.round(value) || min));

function ean13Valid(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < 12; index++) {
    sum += Number(digits[index]) * (index % 2 === 0 ? 1 : 3);
  }
  return (10 - (sum % 10)) % 10 === Number(digits[12]);
}

export const normalizePlu = (value: unknown) =>
  String(value ?? "").replace(/\D/g, "").replace(/^0+/, "");

export function parseWeightBarcode(
  code: string,
  rule: ScaleRule,
): { plu: string; weight: number } | null {
  if (!rule.enabled) return null;
  const digits = code.replace(/\D/g, "");
  const prefix = rule.prefix.replace(/\D/g, "");
  const pluDigits = clampDigits(rule.pluDigits, 1, 9);
  const weightDigits = clampDigits(rule.weightDigits, 1, 9);
  const decimals = clampDigits(rule.weightDecimals, 0, 6);
  const dataLength = prefix.length + pluDigits + weightDigits;
  if (!prefix || dataLength > 13) return null;
  if (!digits.startsWith(prefix)) return null;
  // 13 digits carry the EAN-13 check digit; shorter labels (12) do not.
  if (digits.length !== dataLength && digits.length !== dataLength + 1) {
    return null;
  }
  if (digits.length === 13 && !ean13Valid(digits)) return null;

  const plu = normalizePlu(digits.slice(prefix.length, prefix.length + pluDigits));
  const rawWeight = digits.slice(dataLength - weightDigits, dataLength);
  const weight = Number(rawWeight) / 10 ** decimals;
  if (!plu || !Number.isFinite(weight) || weight <= 0) return null;

  return { plu, weight: Number(weight.toFixed(decimals)) };
}