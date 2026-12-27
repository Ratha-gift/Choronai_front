"use client";

import { useEffect, useState } from "react";
import type { Product } from "./types";
import { normalizePromotions } from "./promotion";
import {
  claimTabLeader,
  postTabMessage,
  subscribeTabMessages,
} from "../../lib/sync-tabs";

type CatalogPage = { products: Product[]; total: number };
type ApiProduct = Record<string, unknown> & { id: string };
type SharedCatalogBody = { rows?: ApiProduct[]; total?: number };

const CACHE_KEY = "choronai-pos-product-pages-v1";
const MAX_CACHED_PAGES = 40;
// A page another tab of this browser fetched after reconnect is reused for a
// few seconds instead of asking the server again for the same rows.
const SHARED_FRESH_MS = 10_000;
const sharedPages = new Map<string, { body: SharedCatalogBody; at: number }>();
let sharedBound = false;
let onlineFetchAt = 0;

function bindCatalogSharing() {
  if (sharedBound) return;
  sharedBound = true;
  subscribeTabMessages((message) => {
    if (message.type !== "catalog" || typeof message.url !== "string") return;
    const body = message.body as SharedCatalogBody;
    if (!body || typeof body !== "object") return;
    sharedPages.set(message.url, { body, at: message.at });
    if (sharedPages.size > MAX_CACHED_PAGES) {
      const oldest = [...sharedPages.entries()].sort(
        (a, b) => a[1].at - b[1].at,
      )[0];
      if (oldest) sharedPages.delete(oldest[0]);
    }
  });
}

function freshShared(url: string): SharedCatalogBody | null {
  if (!onlineFetchAt || Date.now() - onlineFetchAt > SHARED_FRESH_MS)
    return null;
  const entry = sharedPages.get(url);
  if (!entry || entry.at < onlineFetchAt) return null;
  return entry.body;
}

function cacheKey(search: string, category: string, page: number, pageSize: number, warehouseId: string) {
  return JSON.stringify([search.trim().toLowerCase(), category, page, pageSize, warehouseId]);
}

function cachedPage(key: string): CatalogPage | null {
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") as Record<string, CatalogPage>;
    return cache[key] ?? null;
  } catch {
    return null;
  }
}

function cachedOfflinePage(search: string, category: string, page: number, pageSize: number, warehouseId: string): CatalogPage {
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") as Record<string, CatalogPage>;
    const products = new Map<string, Product>();
    for (const [key, result] of Object.entries(cache)) {
      const [cachedSearch, cachedCategory, , , cachedWarehouse] = JSON.parse(key) as [string, string, number, number, string];
      if (cachedWarehouse !== warehouseId || (category !== "all" && cachedCategory !== "all" && cachedCategory !== category)) continue;
      for (const product of result.products) {
        if ((category === "all" || product.category === category) && `${product.sku} ${product.pluCode ?? ""} ${product.name}`.toLowerCase().includes(search.trim().toLowerCase())) {
          products.set(product.id, product);
        }
      }
      // Keep the saved query referenced so corrupted/old cache keys are ignored above.
      void cachedSearch;
    }
    const rows = [...products.values()].sort((a, b) => a.name.localeCompare(b.name));
    return { products: rows.slice(page * pageSize, (page + 1) * pageSize), total: rows.length };
  } catch {
    return { products: [], total: 0 };
  }
}

/** Filters, sorts and pages the workspace catalog when the product API is unreachable. */
export function offlineCatalogPage(
  products: Product[],
  search: string,
  category: string,
  page: number,
  pageSize: number,
): CatalogPage {
  const term = search.trim().toLowerCase();
  const rows = products
    .filter(
      (product) =>
        (category === "all" || product.category === category) &&
        `${product.sku} ${product.pluCode ?? ""} ${product.name}`
          .toLowerCase()
          .includes(term),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    products: rows.slice(page * pageSize, (page + 1) * pageSize),
    total: rows.length,
  };
}

function savePage(key: string, value: CatalogPage) {
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") as Record<string, CatalogPage>;
    cache[key] = value;
    const entries = Object.entries(cache).slice(-MAX_CACHED_PAGES);
    localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    // Product pages remain usable for this session if browser storage is full.
  }
}

function number(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function toProduct(row: ApiProduct, warehouseId: string): Product {
  const stock = (row.stock && typeof row.stock === "object" ? row.stock : {}) as Record<string, unknown>;
  return {
    id: String(row.id),
    name: String(row.name ?? ""),
    sku: String(row.sku ?? ""),
    pluCode: row.plu_code == null && row.pluCode == null ? null : String(row.plu_code ?? row.pluCode),
    category: String(row.category ?? "Other"),
    price: number(row.price),
    cost: row.cost == null ? undefined : number(row.cost),
    quantity: number(row.quantity),
    stockByLocation: Object.fromEntries(Object.entries(stock).map(([id, quantity]) => [JSON.stringify(["", id]), number(quantity)])),
    stockWarehouseId: warehouseId || "all",
    alertQuantity: number(row.alert_quantity),
    image: String(row.image ?? ""),
    updatedAt: row.updated_at ? String(row.updated_at) : null,
    unit: String(row.sale_unit || row.unit || "kg"),
    type: (row.type as Product["type"]) ?? "standard",
    brand: row.brand == null ? undefined : String(row.brand),
    subCategory: row.sub_category == null ? undefined : String(row.sub_category),
    saleUnit: row.sale_unit == null ? undefined : String(row.sale_unit),
    purchaseUnit: row.purchase_unit == null ? undefined : String(row.purchase_unit),
    additional: number(row.additional),
    promotion: row.promotion && typeof row.promotion === "object"
      ? normalizePromotions([row.promotion])[0] ?? null
      : null,
    promotions: Array.isArray(row.promotions)
      ? normalizePromotions(row.promotions)
      : undefined,
    prices: Array.isArray(row.prices)
      ? row.prices.map((item) => {
          const price = item as Record<string, unknown>;
          return { group: String(price.group ?? ""), price: number(price.price) };
        }).filter((item) => item.group)
      : [],
    customFields: Array.isArray(row.custom_fields) ? row.custom_fields.map(String) : [],
    comboItems: Array.isArray(row.combo_items)
      ? row.combo_items.map((item) => {
          const combo = item as Record<string, unknown>;
          return { productId: String(combo.product_id), quantity: number(combo.quantity), price: number(combo.price) };
        })
      : [],
  };
}

/** Fetches a small server page and falls back to the last copy cached in this browser. */
export function usePosCatalog(
  search: string,
  category: string,
  page: number,
  pageSize: number,
  warehouseId: string,
  enabled = true,
) {
  const key = cacheKey(search, category, page, pageSize, warehouseId);
  const [result, setResult] = useState<CatalogPage>(() =>
    typeof window === "undefined" ? { products: [], total: 0 } : cachedPage(key) ?? { products: [], total: 0 },
  );
  const [loading, setLoading] = useState(false);
  const [online, setOnline] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    bindCatalogSharing();
    let timer: number | undefined;
    const retry = () => setAttempt((value) => value + 1);
    const onOnline = () => {
      // One tab starts the refetch; other tabs of this browser reuse its page.
      // A small spread keeps the grid and search hooks from firing together.
      const leader = claimTabLeader();
      const delay = leader
        ? Math.floor(Math.random() * 800)
        : 800 + Math.floor(Math.random() * 1200);
      onlineFetchAt = Date.now();
      window.clearTimeout(timer);
      timer = window.setTimeout(retry, delay);
    };
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    if (!enabled || online) return;
    const timer = window.setInterval(
      () => setAttempt((value) => value + 1),
      15_000,
    );
    return () => window.clearInterval(timer);
  }, [enabled, online]);

  useEffect(() => {
    if (!enabled) return;
    const cached = cachedPage(key) ?? cachedOfflinePage(search, category, page, pageSize, warehouseId);
    setResult(cached);
    let active = true;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      const query = new URLSearchParams({ page: String(page + 1), page_size: String(pageSize), sort: "name", direction: "asc" });
      if (search.trim()) query.set("search", search.trim());
      if (category !== "all") query.set("category", category);
      if (warehouseId) query.set("warehouse_id", warehouseId);
      const url = `/api/backend/products?${query}`;
      const shared = freshShared(url);
      if (shared) {
        const next = {
          products: (shared.rows ?? []).map((row) => toProduct(row, warehouseId)),
          total: number(shared.total),
        };
        if (active) {
          savePage(key, next);
          setResult(next);
          setOnline(true);
          setLoading(false);
        }
        return;
      }
      try {
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) {
          if (active) {
            setOnline(true);
            setError(response.status === 401 ? "unauthenticated" : response.status === 403 ? "forbidden" : `http-${response.status}`);
          }
          return;
        }
        const body = await response.json() as SharedCatalogBody;
        const next = { products: (body.rows ?? []).map((row) => toProduct(row, warehouseId)), total: number(body.total) };
        if (active) {
          const at = Date.now();
          savePage(key, next);
          setResult(next);
          setOnline(true);
          postTabMessage({ type: "catalog", url, body, at });
          sharedPages.set(url, { body, at });
        }
      } catch {
        if (active) {
          setOnline(false);
          setError("offline");
        }
      } finally {
        if (active) setLoading(false);
      }
    }, search.trim() ? 180 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key, page, pageSize, category, search, warehouseId, enabled, attempt]);

  return { ...result, loading, online, error };
}
