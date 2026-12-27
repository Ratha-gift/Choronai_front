"use client";
import { useMemo, useState } from "react";
import { NumberInput } from "@/components/ui/fields";
import { addRow, getRows, setRows, useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import { currentUsername } from "@/lib/auth";
import {
  currencySymbol,
  formatMoney,
  fromTyped,
  makeId,
  toTyped,
} from "@/lib/format";
import { refreshWorkspace, usesLaravel } from "@/lib/sync";
import { notify } from "@/lib/toast";
import { useLanguage } from "@/i18n";
import {
  useProducts,
  updateHistory,
  updateProducts,
} from "@/features/products/store";
import type { Product } from "@/features/products/types";
import { areaTypeOf, kindOf } from "./branch-tree";
import { usePermissions } from "./permissions";

type CatalogItem = { productId: string; price: number };

const text = (value: unknown) =>
  value === null || value === undefined ? "" : String(value);

const productCategory = (product: Product) =>
  String(product.category || "Other");

export function catalogFor(rows: Row[], areaId: string): Row | undefined {
  return rows.find(
    (row) => text(row.branchId ?? row.branch_id) === String(areaId),
  );
}

export function catalogCategories(catalog?: Row): string[] {
  const raw = catalog?.categories;
  return Array.isArray(raw) ? raw.map(String) : [];
}

export function catalogItems(catalog?: Row): CatalogItem[] {
  const raw = catalog?.items;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      const row = item as Record<string, unknown>;
      return {
        productId: text(row.productId ?? row.product_id),
        price: Number(row.price) || 0,
      };
    })
    .filter((item) => item.productId);
}

function PriceInput({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <div className="input-affix">
      <NumberInput
        className="form-control"
        min={0}
        step="any"
        placeholder="—"
        disabled={disabled}
        value={value > 0 ? toTyped(value) : ""}
        onChange={(next) => onChange(Math.max(0, Math.round(fromTyped(next))))}
      />
      <span>{currencySymbol()}</span>
    </div>
  );
}

/** Level 2 Unit: pick one of its Level 3 Areas to assign products and prices. */
export function AreaCatalogPanel({
  node,
  onAddArea,
}: {
  node: Row;
  onAddArea?: (unit: Row) => void;
}) {
  const { l } = useLanguage();
  const kind = kindOf(node);
  if (kind === "unit") return <UnitAreas unit={node} onAddArea={onAddArea} />;
  if (kind === "area") return <AreaRow area={node} />;
  return (
    <p className="modal-intro">
      {l([
        "Choose a Level 2 Unit to assign products, categories and prices to its Level 3 Areas.",
        "សូមជ្រើសកម្រិត២ (តូប ឬ ហាង) ដើម្បីចែកចាយទំនិញ ប្រភេទទំនិញ និងតម្លៃទៅកម្រិត៣។",
      ])}
    </p>
  );
}

function UnitAreas({
  unit,
  onAddArea,
}: {
  unit: Row;
  onAddArea?: (unit: Row) => void;
}) {
  const { l } = useLanguage();
  const { rows: branches } = useCollection("branches");
  const { rows: catalogs } = useCollection("areaCatalogs");
  const areas = branches.filter(
    (row) =>
      kindOf(row) === "area" &&
      String(row.parentId ?? row.parent_id ?? "") === String(unit.id),
  );
  const [activeId, setActiveId] = useState(String(areas[0]?.id ?? ""));
  const active = areas.find((area) => String(area.id) === activeId) ?? areas[0];

  if (!areas.length)
    return (
      <>
        <p className="modal-intro">
          {l([
            "This Level 2 Unit has no Level 3 Area under it yet. Products are assigned per Level 3 Area (Province or Phnom Penh), so add one under this Unit first.",
            "កម្រិត២នេះមិនទាន់មានកម្រិត៣ (ខេត្ត ឬ ភ្នំពេញ) នៅក្រោមវាទេ។ ទំនិញត្រូវកំណត់តាមកម្រិត៣ ដូច្នេះសូមបង្កើតកម្រិត៣នៅក្រោមវាជាមុនសិន។",
          ])}
        </p>
        {onAddArea && (
          <div className="form-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onAddArea(unit)}
            >
              {l([
                "Add Province / Phnom Penh under this Unit",
                "បន្ថែមខេត្ត ឬភ្នំពេញ ក្រោមកម្រិត២នេះ",
              ])}
            </button>
          </div>
        )}
      </>
    );

  const catalog = active ? catalogFor(catalogs, String(active.id)) : undefined;

  return (
    <>
      <p className="modal-intro">
        {l([
          "Level 2 decides which categories, products and selling prices each Level 3 Area gets. Sales and stock stay separate for every shop.",
          "កម្រិត២ កំណត់ថាកម្រិត៣ នីមួយៗត្រូវលក់ប្រភេទទំនិញ ទំនិញ និងតម្លៃណា។ ទិន្នន័យលក់ និងស្តុករបស់ហាងនីមួយៗនៅដាច់ដោយឡែក។",
        ])}
      </p>
      <div className="tabs">
        {areas.map((area) => {
          const id = String(area.id);
          const type = areaTypeOf(area);
          const suffix =
            type === "province"
              ? l(["Province", "ខេត្ត"])
              : type === "phnom_penh"
                ? l(["Phnom Penh", "ភ្នំពេញ"])
                : "";
          return (
            <button
              key={id}
              type="button"
              className={id === String(active?.id) ? "active" : ""}
              onClick={() => setActiveId(id)}
            >
              {l([
                String(area.name ?? ""),
                String(area.nameKm ?? area.name ?? ""),
              ])}
              {suffix ? ` · ${suffix}` : ""}
            </button>
          );
        })}
      </div>
      {active && (
        <div className="tab-panel">
          <AreaEditor
            key={`${String(active.id)}:${text(catalog?.id)}:${text(
              catalog?.updatedAt ?? catalog?.updated_at,
            )}:${text(catalog?.priceGroup ?? catalog?.price_group)}`}
            area={active}
            catalog={catalog}
          />
        </div>
      )}
    </>
  );
}

function AreaRow({ area }: { area: Row }) {
  const { rows: catalogs } = useCollection("areaCatalogs");
  const catalog = catalogFor(catalogs, String(area.id));
  return (
    <AreaEditor
      key={`${String(area.id)}:${text(catalog?.id)}:${text(
        catalog?.updatedAt ?? catalog?.updated_at,
      )}:${text(catalog?.priceGroup ?? catalog?.price_group)}`}
      area={area}
      catalog={catalog}
      readOnly
    />
  );
}

function AreaEditor({
  area,
  catalog,
  readOnly = false,
}: {
  area: Row;
  catalog?: Row;
  readOnly?: boolean;
}) {
  const { l } = useLanguage();
  const { can } = usePermissions();
  const { rows: categories } = useCollection("categories");
  const { products } = useProducts();
  const editable = !readOnly && can("catalog.assign");
  const savedItems = useMemo(() => catalogItems(catalog), [catalog]);
  const savedPrices = useMemo(
    () =>
      Object.fromEntries(
        savedItems.map((item) => [item.productId, item.price]),
      ),
    [savedItems],
  );
  const [draft, setDraft] = useState<{
    categories: string[];
    prices: Record<string, number>;
  }>(() => ({
    categories: catalogCategories(catalog),
    prices: { ...savedPrices },
  }));
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const priceGroup = text(catalog?.priceGroup ?? catalog?.price_group);

  const categoryOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of categories) {
      const code = text(row.code);
      if (code) map.set(code, text(row.name) || code);
    }
    for (const product of products) {
      const code = productCategory(product);
      if (!map.has(code)) map.set(code, code);
    }
    return [...map.entries()].map(([code, name]) => ({ code, name }));
  }, [categories, products]);

  const categoryName = (code: string) =>
    categoryOptions.find((option) => option.code === code)?.name ?? code;

  const visibleProducts = useMemo(() => {
    const term = search.toLowerCase().trim();
    return products.filter(
      (product) =>
        draft.categories.includes(productCategory(product)) &&
        (!term ||
          `${product.name} ${product.sku ?? ""}`.toLowerCase().includes(term)),
    );
  }, [products, draft.categories, search]);

  const selectedCount = Object.keys(draft.prices).length;
  const allVisibleSelected =
    visibleProducts.length > 0 &&
    visibleProducts.every((product) => draft.prices[product.id] !== undefined);
  const someVisibleSelected = visibleProducts.some(
    (product) => draft.prices[product.id] !== undefined,
  );

  function toggleCategory(code: string) {
    setDraft((old) => {
      if (old.categories.includes(code)) {
        const removed = new Set(
          products
            .filter((product) => productCategory(product) === code)
            .map((product) => product.id),
        );
        return {
          categories: old.categories.filter((item) => item !== code),
          prices: Object.fromEntries(
            Object.entries(old.prices).filter(([id]) => !removed.has(id)),
          ),
        };
      }
      return { ...old, categories: [...old.categories, code] };
    });
  }

  function toggleProduct(product: Product) {
    setDraft((old) => {
      const prices = { ...old.prices };
      if (prices[product.id] !== undefined) delete prices[product.id];
      else
        prices[product.id] =
          savedPrices[product.id] ?? Math.max(0, Number(product.price) || 0);
      return { ...old, prices };
    });
  }

  function toggleVisibleProducts() {
    setDraft((old) => {
      const prices = { ...old.prices };
      const allSelected = visibleProducts.every(
        (product) => prices[product.id] !== undefined,
      );
      for (const product of visibleProducts) {
        if (allSelected) delete prices[product.id];
        else if (prices[product.id] === undefined)
          prices[product.id] =
            savedPrices[product.id] ?? Math.max(0, Number(product.price) || 0);
      }
      return { ...old, prices };
    });
  }

  async function save() {
    const allowedIds = new Set(
      products
        .filter((product) =>
          draft.categories.includes(productCategory(product)),
        )
        .map((product) => String(product.id)),
    );
    const items: CatalogItem[] = Object.entries(draft.prices)
      .filter(([productId]) => allowedIds.has(String(productId)))
      .map(([productId, price]) => ({
        productId,
        price: Math.round(Number(price) || 0),
      }));
    if (items.some((item) => item.price < 1)) {
      notify(
        l([
          "Enter a selling price of at least 1 riel for every selected product.",
          "សូមបញ្ចូលតម្លៃលក់យ៉ាងតិច ១ រៀល សម្រាប់ទំនិញដែលបានជ្រើសគ្រប់មុខ។",
        ]),
        "error",
      );
      return;
    }
    setSaving(true);
    try {
      if (usesLaravel()) {
        const response = await fetch(`/api/backend/catalog/areas/${area.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ categories: draft.categories, items }),
        });
        if (!response.ok) {
          let detail = "";
          try {
            const body = (await response.json()) as {
              message?: string;
              errors?: Record<string, string[]>;
            };
            detail = String(
              (body.errors ? Object.values(body.errors).flat()[0] : "") ||
                body.message ||
                "",
            );
          } catch {
            detail = "";
          }
          notify(
            detail
              ? `${l([
                  "Could not save the area catalog.",
                  "រក្សាទុកបញ្ជីទំនិញតំបន់មិនបានទេ។",
                ])} (${detail})`
              : l([
                  "Could not save the area catalog.",
                  "រក្សាទុកបញ្ជីទំនិញតំបន់មិនបានទេ។",
                ]),
            "error",
          );
          return;
        }
        await refreshWorkspace();
      } else {
        saveAreaCatalogLocally(area, draft.categories, items);
      }
      notify(
        l([
          "Products and prices saved for this area.",
          "បានរក្សាទុកទំនិញ និងតម្លៃសម្រាប់តំបន់នេះហើយ។",
        ]),
      );
    } catch {
      notify(
        l([
          "Could not save the area catalog. Check the connection and try again.",
          "រក្សាទុកបញ្ជីទំនិញតំបន់មិនបានទេ។ សូមពិនិត្យការតភ្ជាប់ ហើយព្យាយាមម្តងទៀត។",
        ]),
        "error",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {readOnly ? (
        <p className="alert alert-info">
          {l([
            "Level 2 (Toub/Shop) assigns the products and prices for this Area. To change them, open “Set products for Areas” from the Level 2 row.",
            "កម្រិត២ (តូប/ហាង) ជាអ្នកកំណត់ទំនិញ និងតម្លៃសម្រាប់តំបន់នេះ។ ដើម្បីប្តូរ សូមបើក “កំណត់ទំនិញឱ្យតំបន់” ពីជួរកម្រិត២។",
          ])}
        </p>
      ) : (
        !editable && (
          <p className="alert alert-info">
            {l([
              "You can view this area's products and prices, but changing them needs the Catalog Assignment permission.",
              "អ្នកអាចមើលទំនិញ និងតម្លៃរបស់តំបន់នេះបាន ប៉ុន្តែការកែត្រូវការសិទ្ធិចែកចាយទំនិញតាមតំបន់។",
            ])}
          </p>
        )
      )}
      {priceGroup && (
        <p className="field-hint">
          {l(["Area price group:", "ក្រុមតម្លៃតំបន់៖"])} {priceGroup}
        </p>
      )}
      <div className="field">
        <span className="field-label">{l(["Categories", "ប្រភេទទំនិញ"])}</span>
        <div className="checkbox-row compact">
          {categoryOptions.length === 0 && (
            <span className="muted">
              {l(["No categories yet.", "មិនទាន់មានប្រភេទទំនិញទេ។"])}
            </span>
          )}
          {categoryOptions.map((option) => (
            <label key={option.code}>
              <input
                type="checkbox"
                disabled={!editable}
                checked={draft.categories.includes(option.code)}
                onChange={() => toggleCategory(option.code)}
              />
              {option.name}
            </label>
          ))}
        </div>
      </div>
      <div className="form-actions">
        <input
          className="form-control"
          value={search}
          placeholder={l(["Search product", "ស្វែងរកទំនិញ"])}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {draft.categories.length === 0 ? (
        <p className="modal-intro">
          {l([
            "Tick a category first, then choose the products this area may sell.",
            "សូមជ្រើសប្រភេទទំនិញជាមុន រួចទើបជ្រើសទំនិញដែលតំបន់នេះអាចលក់បាន។",
          ])}
        </p>
      ) : (
        <>
          <p className="field-hint">
            {l([
              `${draft.categories.length} categories · ${selectedCount} products selected`,
              `បានជ្រើស ${draft.categories.length} ប្រភេទ · ${selectedCount} ទំនិញ`,
            ])}
          </p>
          <div className="data-table-wrap">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>
                    {visibleProducts.length > 0 && (
                      <input
                        type="checkbox"
                        disabled={!editable}
                        checked={allVisibleSelected}
                        ref={(element) => {
                          if (element)
                            element.indeterminate =
                              someVisibleSelected && !allVisibleSelected;
                        }}
                        aria-label={l(["Select all", "ជ្រើសទាំងអស់"])}
                        title={l([
                          "Select all shown products",
                          "ជ្រើសទំនិញដែលបង្ហាញទាំងអស់",
                        ])}
                        onChange={toggleVisibleProducts}
                      />
                    )}
                  </th>
                  <th>{l(["Product", "ទំនិញ"])}</th>
                  <th>{l(["Category", "ប្រភេទ"])}</th>
                  <th className="align-right">
                    {l(["Default price", "តម្លៃធម្មតា"])}
                  </th>
                  <th className="align-right">
                    {l(["Area price", "តម្លៃតំបន់"])}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleProducts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="muted">
                      {search
                        ? l([
                            "No product matches this search.",
                            "រកមិនឃើញទំនិញត្រូវនឹងការស្វែងរកនេះទេ។",
                          ])
                        : l([
                            "No products in the selected categories.",
                            "មិនមានទំនិញក្នុងប្រភេទដែលបានជ្រើសទេ។",
                          ])}
                    </td>
                  </tr>
                )}
                {visibleProducts.map((product) => {
                  const checked = draft.prices[product.id] !== undefined;
                  const category = productCategory(product);
                  return (
                    <tr key={product.id}>
                      <td>
                        <input
                          type="checkbox"
                          disabled={!editable}
                          checked={checked}
                          aria-label={product.name}
                          onChange={() => toggleProduct(product)}
                        />
                      </td>
                      <td>
                        {product.name}
                        <small> {product.sku}</small>
                      </td>
                      <td>{categoryName(category)}</td>
                      <td className="align-right">
                        {formatMoney(product.price)}
                      </td>
                      <td className="align-right">
                        {checked ? (
                          editable ? (
                            <PriceInput
                              value={draft.prices[product.id] ?? 0}
                              onChange={(price) =>
                                setDraft((old) => ({
                                  ...old,
                                  prices: {
                                    ...old.prices,
                                    [product.id]: price,
                                  },
                                }))
                              }
                            />
                          ) : (
                            formatMoney(draft.prices[product.id] ?? 0)
                          )
                        ) : (
                          "—"
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {editable && (
        <div className="form-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={save}
          >
            {saving
              ? l(["Saving…", "កំពុងរក្សាទុក…"])
              : l(["Save products & prices", "រក្សាទុកទំនិញ និងតម្លៃ"])}
          </button>
        </div>
      )}
    </>
  );
}

/** Local demo mode: mirrors the server's area price group and product prices. */
function saveAreaCatalogLocally(
  area: Row,
  categories: string[],
  items: CatalogItem[],
) {
  const now = new Date().toISOString();
  const catalogs = getRows("areaCatalogs");
  const existing = catalogFor(catalogs, String(area.id));
  let group = text(existing?.priceGroup ?? existing?.price_group);
  const groups = getRows("priceGroups");
  if (!group) {
    const base = `Area · ${text(area.name || area.nameKm || "Area")}`.slice(
      0,
      120,
    );
    const names = new Set(groups.map((row) => text(row.name)));
    group = base;
    let n = 2;
    while (names.has(group)) {
      const suffix = ` ${n++}`;
      group = `${base.slice(0, 120 - suffix.length)}${suffix}`;
    }
  }
  if (!groups.some((row) => text(row.name) === group))
    addRow("priceGroups", { name: group });

  const next = new Map(items.map((item) => [item.productId, item.price]));
  const changes: {
    productId: string;
    name: string;
    oldPrice: number;
    newPrice: number;
  }[] = [];
  updateProducts((old) =>
    old.map((product) => {
      const current =
        (product.prices ?? []).find((row) => row.group === group)?.price ?? 0;
      const amount = next.get(product.id) ?? 0;
      if (current === amount) return product;
      const rest = (product.prices ?? []).filter((row) => row.group !== group);
      changes.push({
        productId: product.id,
        name: `${product.name} (${group})`,
        oldPrice: current,
        newPrice: amount,
      });
      return {
        ...product,
        prices: amount > 0 ? [...rest, { group, price: amount }] : rest,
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

  const rowData = {
    branchId: String(area.id),
    priceGroup: group,
    categories,
    items,
    updatedAt: now,
  };
  if (existing) {
    setRows("areaCatalogs", (rows) =>
      rows.map((row) =>
        String(row.id) === String(existing.id) ? { ...row, ...rowData } : row,
      ),
    );
  } else {
    addRow("areaCatalogs", rowData);
  }
}
