import type { Product, Promotion } from "./types";

/** Today's local date as YYYY-MM-DD, to compare against promotion start/end. */
function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

const text = (value: unknown) =>
  value === null || value === undefined ? "" : String(value).trim();

function dateText(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  return raw.length > 10 ? raw.slice(0, 10) : raw;
}

/** Keeps only valid scoped promotion entries, normalising dates and blanks. */
export function normalizePromotions(value: unknown): Promotion[] {
  if (!Array.isArray(value)) return [];
  const out: Promotion[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const price = Number(row.price);
    if (!Number.isFinite(price) || price <= 0) continue;
    const group = text(row.group);
    const branchId = text(row.branchId ?? row.branch_id);
    out.push({
      price,
      start: dateText(row.start),
      end: dateText(row.end),
      group: group || null,
      branchId: branchId || null,
    });
  }
  return out;
}

type PromotionSource = Pick<Product, "promotion"> & {
  promotions?: Product["promotions"];
};

/** The promotions saved on a product; an explicit list wins over the legacy single one. */
export function productPromotions(product: PromotionSource): Promotion[] {
  if (Array.isArray(product.promotions))
    return normalizePromotions(product.promotions);
  if (product.promotion) return normalizePromotions([product.promotion]);
  return [];
}

/**
 * The promotion price that wins for a shop on `date` (YYYY-MM-DD, default
 * today): a promotion for that Level 3 Area beats one for the price group,
 * which beats an all-shops promotion. Dates are inclusive.
 */
export function promotionPriceFor(
  product: Pick<Product, "promotion"> & { promotions?: Product["promotions"] },
  date: string = today(),
  priceGroup?: string,
  areaId?: string,
): number | null {
  let best: number | null = null;
  let bestRank = -1;
  for (const promo of productPromotions(product)) {
    if (promo.start && promo.start > date) continue;
    if (promo.end && promo.end < date) continue;
    let rank: number;
    if (promo.branchId) {
      if (!areaId || String(areaId) !== promo.branchId) continue;
      rank = 2;
    } else if (promo.group) {
      if (promo.group !== priceGroup) continue;
      rank = 1;
    } else {
      rank = 0;
    }
    if (rank > bestRank) {
      bestRank = rank;
      best = promo.price;
    }
  }
  return best;
}

/**
 * True when a promotion is live on `date` for the given price group / Area.
 */
export function promotionActive(
  product: Pick<Product, "promotion"> & { promotions?: Product["promotions"] },
  date: string = today(),
  priceGroup?: string,
  areaId?: string,
): boolean {
  return promotionPriceFor(product, date, priceGroup, areaId) !== null;
}

/**
 * The price to charge now: the winning promotion price while live,
 * otherwise the normal selling price.
 */
export function activePrice(
  product: Pick<Product, "price" | "promotion"> & {
    promotions?: Product["promotions"];
  },
  date?: string,
  priceGroup?: string,
  areaId?: string,
): number {
  return (
    promotionPriceFor(product, date, priceGroup, areaId) ?? product.price
  );
}

/**
 * Old single-column view of a new list: an all-shops promotion first, then a
 * normal (non-Area) price group promotion. Mirrors Promotions::legacyProjection.
 */
export function legacyPromotionProjection(
  promotions: Promotion[],
  isAreaGroup: (name: string) => boolean,
): Promotion | null {
  const global = promotions.find((promo) => !promo.branchId && !promo.group);
  if (global) return global;
  return (
    promotions.find(
      (promo) =>
        !promo.branchId &&
        !!promo.group &&
        !isAreaGroup(String(promo.group)),
    ) ?? null
  );
}
