"use client";
import { currentUsername } from "@/lib/auth";
import { makeId } from "@/lib/format";
import { createSignal } from "@/lib/signal";
import { getProducts, updateHistory, updateProducts } from "./store";
import type { Category, PriceGroupPrice, Product } from "./types";

/** Which product dialog is open; dialogs are mounted once in the layout. */
export type ProductDialog =
  | { kind: "details"; product: Product }
  | { kind: "history"; productId?: string }
  | null;
export const [useProductDialog, openProductDialog] =
  createSignal<ProductDialog>(null);

export type ProductInput = Omit<Product, "id" | "updatedAt">;

const priceMap = (prices?: PriceGroupPrice[]) =>
  Object.fromEntries((prices ?? []).map((row) => [row.group, row.price]));

/** Creates or updates a product. Price changes are recorded in history. */
export function saveProduct(input: ProductInput, existing?: Product) {
  const now = new Date().toISOString();
  if (existing) {
    const priceChanged = existing.price !== input.price;
    const before = priceMap(existing.prices);
    const after = priceMap(input.prices);
    const changedGroups = [...new Set([...Object.keys(before), ...Object.keys(after)])]
      .filter((group) => before[group] !== after[group]);
    updateProducts((old) =>
      old.map((product) =>
        product.id === existing.id
          ? {
              ...product,
              ...input,
              ...(input.type === "service" || input.type === "combo"
                ? { stockByLocation: {}, quantity: 0 }
                : {}),
              updatedAt:
                priceChanged || changedGroups.length ? now : product.updatedAt,
            }
          : product,
      ),
    );
    const changes = [
      ...(priceChanged
        ? [{ group: "", oldPrice: existing.price, newPrice: input.price }]
        : []),
      ...changedGroups.map((group) => ({
        group,
        oldPrice: before[group] ?? 0,
        newPrice: after[group] ?? 0,
      })),
    ];
    if (changes.length)
      updateHistory((old) => [
        ...changes.map(({ group, oldPrice, newPrice }) => ({
          id: makeId(),
          productId: existing.id,
          name: group ? `${input.name} (${group})` : input.name,
          oldPrice,
          newPrice,
          actor: currentUsername(),
          at: now,
        })),
        ...old,
      ]);
    return changes.length ? "price" : "saved";
  }
  updateProducts((old) => [{ ...input, id: makeId(), updatedAt: now }, ...old]);
  return "added";
}

export const deleteProduct = (id: string) =>
  updateProducts((old) => old.filter((product) => product.id !== id));

/**
 * Saves one price group's selling prices from Settings → Price Groups.
 * 0 or blank removes the group price, so the shop sells at the product price.
 */
export function savePriceGroupPrices(
  group: string,
  prices: Record<string, number>,
) {
  const now = new Date().toISOString();
  const changes: {
    productId: string;
    name: string;
    oldPrice: number;
    newPrice: number;
  }[] = [];
  updateProducts((old) =>
    old.map((product) => {
      const next = prices[product.id];
      if (next === undefined) return product;
      const amount = Math.max(0, Math.round(next));
      const current =
        (product.prices ?? []).find((row) => row.group === group)?.price ?? 0;
      if (amount === current) return product;
      const rest = (product.prices ?? []).filter(
        (row) => row.group !== group,
      );
      changes.push({
        productId: product.id,
        name: `${product.name} (${group})`,
        oldPrice: current,
        newPrice: amount,
      });
      return {
        ...product,
        prices:
          amount > 0 ? [...rest, { group, price: amount }] : rest,
        updatedAt: now,
      };
    }),
  );
  if (changes.length)
    updateHistory((old) => [
      ...changes.map((change) => ({
        id: makeId(),
        ...change,
        actor: currentUsername(),
        at: now,
      })),
      ...old,
    ]);
  return changes.length;
}

export function nextSku(category: Category) {
  const prefix =
    category === "Fish" ? "FISH" : category === "Meat" ? "MEAT" : "ITEM";
  const used = new Set(getProducts().map((product) => product.sku));
  let n = 1;
  while (used.has(`${prefix}-${String(n).padStart(3, "0")}`)) n++;
  return `${prefix}-${String(n).padStart(3, "0")}`;
}

export const CSV_COLUMNS = [
  "Name",
  "Code",
  "Category",
  "Unit",
  "Cost",
  "Price",
  "Quantity",
  "Alert Quantity",
];
