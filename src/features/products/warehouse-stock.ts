"use client";
import { useMemo } from "react";
import { useCollection } from "@/data/collections";
import type { Transaction } from "@/data/types";
import { usesLaravel } from "@/lib/sync";
import { useSettings } from "@/features/settings/store";
import {
  appliedStock,
  KINDS,
  lineDelta,
  type TransactionKind,
} from "@/features/transactions/kinds";
import { productStock, tracksStock, useProducts } from "./store";
import type { Product } from "./types";

const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Stock of each product in one warehouse, or null for "All Warehouses".
 *
 * With Laravel the server's stock_levels are authoritative and arrive with
 * each product (stockByLocation); the documents below are the demo browser's
 * only record. Replaying them in Laravel mode misses stock the server moved
 * without a matching document (imported opening stock, a transfer posted
 * before both sides had documents), so the list showed 5 kg where the
 * product dialog's stock table said 35 kg. The replay stays for demo mode.
 */
export function useWarehouseStock(
  warehouse: string | string[] | null | undefined,
) {
  const { products } = useProducts();
  const [settings] = useSettings("system");
  const sales = useCollection<Transaction>("sales").rows;
  const saleReturns = useCollection<Transaction>("saleReturns").rows;
  const receives = useCollection<Transaction>("stockReceives").rows;
  const issues = useCollection<Transaction>("stockIssues").rows;
  const adjustments = useCollection<Transaction>("adjustments").rows;
  const warehouses = useCollection("warehouses").rows;
  const defaultWarehouse = String(settings.defaultWarehouse ?? "");
  const isList = Array.isArray(warehouse);
  const warehouseKey = isList
    ? (warehouse as string[]).join("")
    : String(warehouse ?? "");
  const requested = useMemo(
    () =>
      isList
        ? [
            ...new Set(
              warehouseKey ? warehouseKey.split("").filter(Boolean) : [],
            ),
          ]
        : warehouseKey
          ? [warehouseKey]
          : null,
    [isList, warehouseKey],
  );

  return useMemo(() => {
    if (requested === null) return null;
    if (!requested.length) {
      // A user with no selling branch in scope sees no stock.
      return new Map(products.map((product) => [product.id, 0]));
    }
    if (usesLaravel()) {
      const warehouseIds = new Set(
        requested.map((name) =>
          String(warehouses.find((row) => row.name === name)?.id ?? name),
        ),
      );
      return new Map(
        products.map((product) => {
          let total = 0;
          // Saved balances are keyed by [branch id, warehouse id].
          for (const [key, quantity] of Object.entries(
            product.stockByLocation ?? {},
          )) {
            try {
              const [, id] = JSON.parse(key) as [string, string];
              if (warehouseIds.has(String(id))) total += quantity;
            } catch {
              // A key that is not [branch, warehouse] belongs nowhere.
            }
          }
          return [product.id, round(total)];
        }),
      );
    }
    const byId = new Map(products.map((product) => [product.id, product]));

    /** Stock change per product from the documents of one warehouse. */
    const movedIn = (name: string) => {
      const moved = new Map<string, number>();
      const add = (productId: string, delta: number) => {
        const product = byId.get(productId);
        // Combos move the stock of their parts.
        if (product?.type === "combo")
          for (const part of product.comboItems ?? [])
            add(part.productId, delta * part.quantity);
        else if (product && tracksStock(product))
          moved.set(productId, (moved.get(productId) ?? 0) + delta);
      };
      const documents: [Transaction[], TransactionKind | null][] = [
        [receives, "stock-receive"],
        [issues, "stock-issue"],
        [adjustments, "adjustment"],
        [saleReturns, "sale-return"],
        [sales, null],
      ];
      for (const [rows, kindId] of documents)
        for (const row of rows) {
          if (row.warehouse !== name) continue;
          // Only documents that have actually moved stock: a pending or
          // rejected transfer (or adjustment) has not, so it must not count.
          if (kindId && !appliedStock(kindId, row)) continue;
          const kind = kindId ? KINDS[kindId] : null;
          for (const line of row.items)
            add(line.productId, kind ? lineDelta(kind, line) : -line.quantity);
        }
      return moved;
    };

    // Default warehouse = total minus what is in the other warehouses.
    const others = new Set(
      [...receives, ...issues, ...adjustments, ...saleReturns, ...sales]
        .map((row) => row.warehouse ?? "")
        .filter((name) => name && name !== defaultWarehouse),
    );
    const totals = new Map<string, number>();
    for (const name of requested) {
      let moved: Map<string, number>;
      if (name !== defaultWarehouse) {
        moved = movedIn(name);
      } else {
        const elsewhere = new Map<string, number>();
        for (const other of others)
          for (const [id, quantity] of movedIn(other))
            elsewhere.set(id, (elsewhere.get(id) ?? 0) + quantity);
        moved = new Map(
          products.map((product: Product) => [
            product.id,
            productStock(product) - (elsewhere.get(product.id) ?? 0),
          ]),
        );
      }
      for (const [id, quantity] of moved)
        totals.set(id, (totals.get(id) ?? 0) + quantity);
    }
    return new Map(
      products.map((product) => [product.id, round(totals.get(product.id) ?? 0)]),
    );
  }, [
    requested,
    defaultWarehouse,
    products,
    warehouses,
    sales,
    saleReturns,
    receives,
    issues,
    adjustments,
  ]);
}
