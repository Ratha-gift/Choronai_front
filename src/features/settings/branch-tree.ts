import type { Row } from "@/data/types";

/** The management tree kept in the branches collection: company → unit → area → branch. */
export type BranchKind = "company" | "unit" | "area" | "branch";

export const BRANCH_KINDS: BranchKind[] = ["company", "unit", "area", "branch"];

/** The parent kind each kind must sit under (null = top level). */
export const PARENT_KIND: Record<BranchKind, BranchKind | null> = {
  company: null,
  unit: "company",
  area: "unit",
  branch: "area",
};

export const kindOf = (row: unknown): BranchKind => {
  const kind = String((row as { kind?: unknown } | null)?.kind ?? "");
  return BRANCH_KINDS.includes(kind as BranchKind)
    ? (kind as BranchKind)
    : "branch";
};

/** Only kind "branch" rows are shops (they sell and own a warehouse). */
export const isSellingBranch = (row: Row) => kindOf(row) === "branch";

/** Level 2 units are either a Toub (stall) or a Shop. */
export type UnitType = "toub" | "shop";

export const UNIT_TYPES: UnitType[] = ["toub", "shop"];

export const unitTypeOf = (row: unknown): UnitType | "" => {
  const raw = row as { unitType?: unknown; unit_type?: unknown } | null;
  const value = String(raw?.unitType ?? raw?.unit_type ?? "");
  return UNIT_TYPES.includes(value as UnitType) ? (value as UnitType) : "";
};

/** Level 3 areas are either a Province or Phnom Penh. */
export type AreaType = "province" | "phnom_penh";

export const AREA_TYPES: AreaType[] = ["province", "phnom_penh"];

export const areaTypeOf = (row: unknown): AreaType | "" => {
  const raw = row as { areaType?: unknown; area_type?: unknown } | null;
  const value = String(raw?.areaType ?? raw?.area_type ?? "");
  return AREA_TYPES.includes(value as AreaType) ? (value as AreaType) : "";
};

export const sellingBranches = (rows: Row[]) => rows.filter(isSellingBranch);

/** The node itself and every node below it (cycle-safe). */
export function descendantIds(rootId: string, rows: Row[]): string[] {
  const children = new Map<string, string[]>();
  for (const row of rows) {
    const parent = row.parentId ? String(row.parentId) : "";
    if (!parent) continue;
    const list = children.get(parent) ?? [];
    list.push(String(row.id));
    children.set(parent, list);
  }
  const out: string[] = [];
  const seen = new Set<string>();
  const stack = [String(rootId)];
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    for (const child of children.get(id) ?? []) stack.push(child);
  }
  return out;
}

/**
 * Selling branch ids under the given node ids, including the nodes themselves
 * when they are branches. Mirrors the server (BranchTree::sellingBranchIds).
 */
export function sellingBranchIds(nodeIds: string[], rows: Row[]): string[] {
  const byId = new Map(rows.map((row) => [String(row.id), row]));
  const out: string[] = [];
  for (const nodeId of nodeIds) {
    if (!byId.has(String(nodeId))) continue;
    for (const id of descendantIds(nodeId, rows)) {
      const row = byId.get(id);
      if (row && isSellingBranch(row)) out.push(id);
    }
  }
  return [...new Set(out)];
}

/** Rows in tree order (parent before its children, children in list order). */
export function treeOrder(rows: Row[]): Row[] {
  const byId = new Map(rows.map((row) => [String(row.id), row]));
  const children = new Map<string, Row[]>();
  const roots: Row[] = [];
  for (const row of rows) {
    const parent = row.parentId ? String(row.parentId) : "";
    if (parent && byId.has(parent) && parent !== String(row.id)) {
      const list = children.get(parent) ?? [];
      list.push(row);
      children.set(parent, list);
    } else {
      roots.push(row);
    }
  }
  const out: Row[] = [];
  const seen = new Set<string>();
  const visit = (row: Row) => {
    const id = String(row.id);
    if (seen.has(id)) return;
    seen.add(id);
    out.push(row);
    for (const child of children.get(id) ?? []) visit(child);
  };
  for (const root of roots) visit(root);
  // Rows in a cycle have no root: still show them once.
  for (const row of rows) visit(row);
  return out;
}

/** 0 for a top-level node, 1 for its child, and so on (cycle-safe). */
export function depthOf(row: Row, byId: Map<string, Row>): number {
  let depth = 0;
  const seen = new Set<string>([String(row.id)]);
  let parent = row.parentId ? String(row.parentId) : "";
  while (parent && byId.has(parent) && !seen.has(parent)) {
    seen.add(parent);
    depth += 1;
    parent = byId.get(parent)?.parentId
      ? String(byId.get(parent)!.parentId)
      : "";
  }
  return depth;
}

/** Whether `value` (a branch or warehouse name) is inside the name scope. */
export const inScope = (scope: string[] | null, value: unknown) =>
  scope === null || scope.includes(String(value ?? ""));

const rawField = (row: unknown, keys: string[]) => {
  const record = row as Record<string, unknown> | null | undefined;
  for (const key of keys) {
    const value = record?.[key];
    if (value !== null && value !== undefined && value !== "")
      return String(value);
  }
  return "";
};

/** Unit (Toub/Shop) and Area (Province/Phnom Penh) types above a branch. */
export function branchUnitArea(
  row: Row | null | undefined,
  rows: Row[],
): { unitType: UnitType | ""; areaType: AreaType | "" } {
  const byId = new Map(rows.map((item) => [String(item.id), item]));
  let unitType: UnitType | "" = "";
  let areaType: AreaType | "" = "";
  let current = row;
  const seen = new Set<string>();
  while (current && !seen.has(String(current.id))) {
    seen.add(String(current.id));
    const kind = kindOf(current);
    if (!unitType && kind === "unit") unitType = unitTypeOf(current);
    if (!areaType && kind === "area") areaType = areaTypeOf(current);
    const parentId = rawField(current, ["parentId", "parent_id"]);
    current = parentId ? byId.get(parentId) : undefined;
  }
  return { unitType, areaType };
}

/** The shop branch linked to a warehouse (snapshot branchId/branch, or branch.warehouse). */
export function shopBranchForWarehouse(
  warehouse: Row | null | undefined,
  branches: Row[],
): Row | null {
  if (!warehouse) return null;
  const shops = branches.filter(isSellingBranch);
  const branchId = rawField(warehouse, ["branchId", "branch_id"]);
  if (branchId) {
    const byId = shops.find((branch) => String(branch.id) === branchId);
    if (byId) return byId;
  }
  const name = rawField(warehouse, ["name"]);
  if (name) {
    const byWarehouse = shops.find(
      (branch) => String(branch.warehouse ?? "") === name,
    );
    if (byWarehouse) return byWarehouse;
  }
  const branchName = rawField(warehouse, ["branch"]);
  if (branchName) {
    const byName = shops.find(
      (branch) =>
        String(branch.name ?? "") === branchName ||
        String(branch.nameKm ?? branch.name_km ?? "") === branchName,
    );
    if (byName) return byName;
  }
  return null;
}

export const isShopWarehouse = (
  warehouse: Row | null | undefined,
  branches: Row[],
) => shopBranchForWarehouse(warehouse, branches) !== null;

/** The Level 3 Area above a shop-linked warehouse, when there is one. */
export function areaForWarehouse(
  warehouse: Row | null | undefined,
  branches: Row[],
): Row | null {
  const shop = shopBranchForWarehouse(warehouse, branches);
  const parentId = rawField(shop, ["parentId", "parent_id"]);
  if (!parentId) return null;
  const area = branches.find(
    (branch) => String(branch.id) === parentId && kindOf(branch) === "area",
  );
  return area ?? null;
}

/** The Area catalog's price group for this warehouse ("" when none is set yet). */
export function areaPriceGroupFor(
  warehouse: Row | null | undefined,
  branches: Row[],
  catalogs: Row[],
): string {
  const area = areaForWarehouse(warehouse, branches);
  if (!area) return "";
  const catalog = catalogs.find(
    (row) => rawField(row, ["branchId", "branch_id"]) === String(area.id),
  );
  return rawField(catalog, ["priceGroup", "price_group"]);
}

/** The Area catalog row for a shop warehouse's Area, or null when none is saved. */
export function catalogForWarehouse(
  warehouse: Row | null | undefined,
  branches: Row[],
  catalogs: Row[],
): Row | null {
  const area = areaForWarehouse(warehouse, branches);
  if (!area) return null;
  return (
    catalogs.find(
      (row) => rawField(row, ["branchId", "branch_id"]) === String(area.id),
    ) ?? null
  );
}

/**
 * Product ids a shop warehouse may sell. Null means no Area catalog is set
 * (show everything); an empty array means the catalog has no products yet.
 */
export function allowedProductIdsForWarehouse(
  warehouse: Row | null | undefined,
  branches: Row[],
  catalogs: Row[],
): string[] | null {
  const catalog = catalogForWarehouse(warehouse, branches, catalogs);
  if (!catalog) return null;
  const items = Array.isArray(catalog.items) ? catalog.items : [];
  const ids = items
    .map((item) => rawField(item, ["productId", "product_id"]))
    .filter(Boolean);
  return [...new Set(ids)];
}

/** Categories ticked on a shop warehouse's Area catalog (null when no catalog). */
export function allowedCategoriesForWarehouse(
  warehouse: Row | null | undefined,
  branches: Row[],
  catalogs: Row[],
): string[] | null {
  const catalog = catalogForWarehouse(warehouse, branches, catalogs);
  if (!catalog) return null;
  const categories = Array.isArray(catalog.categories)
    ? catalog.categories
    : [];
  return [
    ...new Set(categories.map((value) => String(value ?? "")).filter(Boolean)),
  ];
}

/**
 * Option A: a shop warehouse sells at its Area catalog's price group; the
 * warehouse's own price group is only the fallback before a catalog is set.
 */
export function effectivePriceGroup(
  warehouse: Row | null | undefined,
  branches: Row[],
  catalogs: Row[],
): string {
  return (
    areaPriceGroupFor(warehouse, branches, catalogs) ||
    rawField(warehouse, ["priceGroup", "price_group"])
  );
}

/** Price groups owned by an Area catalog are read-only in Settings → Price Groups. */
export function isAreaPriceGroup(name: string, catalogs: Row[]): boolean {
  if (!name) return false;
  return catalogs.some(
    (row) => rawField(row, ["priceGroup", "price_group"]) === name,
  );
}
