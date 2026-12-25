"use client";
import { addRow, getRows, setRows } from "@/data/collections";
import type { Row } from "@/data/types";
import { currentUsername } from "@/lib/auth";
import { makeId } from "@/lib/format";
import { createSignal } from "@/lib/signal";
import { usesLaravel } from "@/lib/sync";
import { kindOf } from "@/features/settings/branch-tree";
import { getProducts, updateHistory, updateProducts } from "./store";
import type {
  Category,
  PriceChange,
  PriceGroupPrice,
  Product,
} from "./types";

/** Which product dialog is open; dialogs are mounted once in the layout. */
export type ProductDialog =
  | { kind: "details"; product: Product }
  | { kind: "history"; productId?: string }
  | null;
export const [useProductDialog, openProductDialog] =
  createSignal<ProductDialog>(null);

export type ProductInput = Omit<Product, "id" | "updatedAt"> & {
  /** Level 3 Area ids from Apply to Organization; omitted = leave unchanged. */
  appliesTo?: string[];
};

/** `appliesTo` rides in the product row to the workspace, then the server row replaces it. */
type StoredProduct = Product & { appliesTo?: string[] };

const priceMap = (prices?: PriceGroupPrice[]) =>
  Object.fromEntries((prices ?? []).map((row) => [row.group, row.price]));

/** Creates or updates a product. Price changes are recorded in history. */
export function saveProduct(input: ProductInput, existing?: Product) {
  const now = new Date().toISOString();
  const { appliesTo, ...fields } = input;
  const carriesAreas = appliesTo !== undefined && usesLaravel();
  const productId = existing?.id ?? makeId();
  let result: "price" | "saved" | "added";
  if (existing) {
    const priceChanged = existing.price !== fields.price;
    const before = priceMap(existing.prices);
    const after = priceMap(fields.prices);
    const changedGroups = [
      ...new Set([...Object.keys(before), ...Object.keys(after)]),
    ].filter((group) => before[group] !== after[group]);
    updateProducts((old) =>
      old.map((product) =>
        product.id === existing.id
          ? ({
              ...product,
              ...fields,
              ...(carriesAreas ? { appliesTo } : {}),
              ...(fields.type === "service" || fields.type === "combo"
                ? { stockByLocation: {}, quantity: 0 }
                : {}),
              updatedAt:
                priceChanged || changedGroups.length ? now : product.updatedAt,
            } as StoredProduct)
          : product,
      ),
    );
    const changes = [
      ...(priceChanged
        ? [{ group: "", oldPrice: existing.price, newPrice: fields.price }]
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
          name: group ? `${fields.name} (${group})` : fields.name,
          oldPrice,
          newPrice,
          actor: currentUsername(),
          at: now,
        })),
        ...old,
      ]);
    result = changes.length ? "price" : "saved";
  } else {
    updateProducts((old) => [
      {
        ...fields,
        ...(carriesAreas ? { appliesTo } : {}),
        id: productId,
        updatedAt: now,
      } as StoredProduct,
      ...old,
    ]);
    result = "added";
  }
  // Laravel mode returns the Area catalog rows and the refreshed product in
  // the workspace answer; demo mode mirrors those side effects locally.
  if (appliesTo !== undefined && !usesLaravel()) {
    const areaChanges = applyOrganizationLocally(productId, appliesTo);
    if (areaChanges > 0 && result !== "added") result = "price";
  }
  return result;
}

const rowText = (value: unknown) =>
  value === null || value === undefined ? "" : String(value).trim();

type LocalCatalog = {
  id: string;
  branchId: string;
  priceGroup: string;
  categories: string[];
  items: { productId: string; price: number }[];
  updatedAt: string;
  [key: string]: unknown;
};

function localCatalog(row: Row): LocalCatalog {
  const rawItems = Array.isArray(row.items) ? row.items : [];
  const items: { productId: string; price: number }[] = [];
  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    const productId = rowText(entry.productId ?? entry.product_id);
    if (!productId) continue;
    items.push({ productId, price: Number(entry.price) || 0 });
  }
  return {
    ...row,
    id: rowText(row.id),
    branchId: rowText(row.branchId ?? row.branch_id),
    priceGroup: rowText(row.priceGroup ?? row.price_group),
    categories: Array.isArray(row.categories)
      ? row.categories.map((value) => String(value)).filter(Boolean)
      : [],
    items,
    updatedAt: rowText(row.updatedAt ?? row.updated_at),
  };
}

/**
 * Demo mode: the same membership rules as AreaCatalogService. Existing Area
 * prices are kept; new Areas get the base price; leaving an Area removes only
 * that product from its catalog and price group.
 */
function applyOrganizationLocally(productId: string, targetAreas: string[]) {
  const product = getProducts().find((item) => item.id === productId);
  if (!product) return 0;
  const branches = getRows("branches");
  const target = new Set(targetAreas.map(String));
  const catalogs = getRows("areaCatalogs").map(localCatalog);
  const groupNames = new Set(
    getRows("priceGroups")
      .map((row) => rowText(row.name))
      .filter(Boolean),
  );
  let prices = [...(product.prices ?? [])];
  const history: PriceChange[] = [];
  const now = new Date().toISOString();
  const actor = currentUsername();
  let catalogsChanged = false;
  let pricesChanged = false;

  const ensureGroup = (area: Row, current: string) => {
    if (current) {
      if (!groupNames.has(current)) {
        addRow("priceGroups", { name: current });
        groupNames.add(current);
      }
      return current;
    }
    const base = `Area · ${rowText(
      area.name || area.nameKm || area.name_km || "Area",
    )}`.slice(0, 120);
    let group = base;
    let n = 2;
    while (groupNames.has(group)) {
      const suffix = ` ${n++}`;
      group = `${base.slice(0, 120 - suffix.length)}${suffix}`;
    }
    addRow("priceGroups", { name: group });
    groupNames.add(group);
    return group;
  };

  const priceOf = (group: string) =>
    prices.find((row) => row.group === group)?.price ?? 0;
  const setPrice = (group: string, amount: number) => {
    const rest = prices.filter((row) => row.group !== group);
    prices = amount > 0 ? [...rest, { group, price: amount }] : rest;
    pricesChanged = true;
  };
  const logChange = (group: string, oldPrice: number, newPrice: number) => {
    if (oldPrice === newPrice) return;
    history.push({
      id: makeId(),
      productId,
      name: `${product.name} · ${group}`,
      oldPrice,
      newPrice,
      actor,
      at: now,
    });
  };

  for (const areaId of target) {
    const area = branches.find((row) => rowText(row.id) === areaId);
    if (!area || kindOf(area) !== "area") continue;
    let catalog = catalogs.find((row) => row.branchId === areaId);
    let dirty = false;
    if (!catalog) {
      catalog = {
        id: makeId(),
        branchId: areaId,
        priceGroup: "",
        categories: [],
        items: [],
        updatedAt: now,
      };
      catalogs.push(catalog);
      dirty = true;
    }
    const group = ensureGroup(area, catalog.priceGroup);
    if (group !== catalog.priceGroup) {
      catalog.priceGroup = group;
      dirty = true;
    }
    if (catalog.items.some((item) => item.productId === productId)) {
      if (dirty) {
        catalog.updatedAt = now;
        catalogsChanged = true;
      }
      continue;
    }
    const price = Math.max(0, Math.round(product.price));
    if (price < 1) continue;
    const category = String(product.category || "Other");
    if (!catalog.categories.includes(category)) {
      catalog.categories = [...catalog.categories, category];
    }
    catalog.items = [...catalog.items, { productId, price }];
    catalog.updatedAt = now;
    catalogsChanged = true;
    const old = priceOf(group);
    setPrice(group, price);
    logChange(group, old, price);
  }

  for (const catalog of catalogs) {
    if (target.has(catalog.branchId)) continue;
    const removed = catalog.items.find((item) => item.productId === productId);
    if (!removed) continue;
    catalog.items = catalog.items.filter(
      (item) => item.productId !== productId,
    );
    catalog.updatedAt = now;
    catalogsChanged = true;
    const group = catalog.priceGroup;
    if (!group) continue;
    const stored = prices.find((row) => row.group === group);
    const old = stored ? stored.price : Math.round(removed.price);
    if (stored) setPrice(group, 0);
    logChange(group, old, 0);
  }

  if (catalogsChanged) setRows("areaCatalogs", () => catalogs);
  if (pricesChanged)
    updateProducts((old) =>
      old.map((item) =>
        item.id === productId ? { ...item, prices, updatedAt: now } : item,
      ),
    );
  if (history.length) updateHistory((old) => [...history, ...old]);
  return history.length || (pricesChanged ? 1 : 0);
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
