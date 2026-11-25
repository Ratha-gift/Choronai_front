import type { Product } from "./types";

/** Today's local date as YYYY-MM-DD, to compare against promotion start/end. */
function today(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * True when the product's promotion is live on `date` (YYYY-MM-DD, default
 * today) for the given price group. A promotion tied to a group only applies
 * when that is the group of the warehouse being sold from.
 */
export function promotionActive(
  product: Pick<Product, "promotion">,
  date: string = today(),
  priceGroup?: string,
): boolean {
  const promo = product.promotion;
  return (
    !!promo &&
    promo.price > 0 &&
    (!promo.group || promo.group === priceGroup) &&
    (!promo.start || promo.start <= date) &&
    (!promo.end || promo.end >= date)
  );
}

/**
 * The price to charge now: the promotion price while the promotion is live,
 * otherwise the normal selling price.
 */
export function activePrice(
  product: Pick<Product, "price" | "promotion">,
  date?: string,
  priceGroup?: string,
): number {
  return promotionActive(product, date, priceGroup)
    ? product.promotion!.price
    : product.price;
}
