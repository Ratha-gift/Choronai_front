import type { Label } from "@/i18n";

/** Friendly names for the collections a pending change can touch. */
export const AREA: Record<string, Label> = {
  sales: ["Sale", "ការលក់"],
  saleReturns: ["Return", "ការត្រឡប់"],
  registers: ["Register", "បញ្ជរ"],
  customers: ["Customer", "អតិថិជន"],
  suppliers: ["Supplier", "អ្នកផ្គត់ផ្គង់"],
  "next-catalog": ["Product", "ផលិតផល"],
  stockReceives: ["Stock Receive", "ទទួលស្តុក"],
  stockIssues: ["Stock Issue", "បញ្ចេញស្តុក"],
  adjustments: ["Stock Adjustment", "កែតម្រូវស្តុក"],
  users: ["User", "អ្នកប្រើ"],
  memberCards: ["Member Card", "កាតសមាជិក"],
};

export const cleanKey = (key: string) =>
  key.replace(/^choronai-/, "").replace(/-v\d+$/, "");
