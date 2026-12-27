import { getRows, useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import { PriceGroupPrices } from "@/features/products/components/price-group-prices";
import { getProducts } from "@/features/products/store";
import { AreaCatalogPanel, catalogFor } from "@/features/settings/area-catalog-panel";
import {
  PARENT_KIND,
  areaPriceGroupFor,
  areaTypeOf,
  depthOf,
  descendantIds,
  effectivePriceGroup,
  isAreaPriceGroup,
  isSellingBranch,
  isShopWarehouse,
  kindOf,
  treeOrder,
  unitTypeOf,
} from "@/features/settings/branch-tree";
import { useLanguage } from "@/i18n";
import type { ResourceDef } from "../types";
import { col, field, required } from "./helpers";

const KIND_LABEL: Record<string, [string, string]> = {
  company: ["Company", "ក្រុមហ៊ុន"],
  unit: ["Unit (Toub or Shop)", "កម្រិត២ (តូប ឬ ហាង)"],
  area: ["Area (Province or Phnom Penh)", "កម្រិត៣ (ខេត្ត ឬ ភ្នំពេញ)"],
  branch: ["Shop Branch", "សាខា (ហាង)"],
};

const UNIT_LABEL: Record<string, [string, string]> = {
  toub: ["Toub", "តូប"],
  shop: ["Shop", "ហាង"],
};

const AREA_LABEL: Record<string, [string, string]> = {
  province: ["Province", "ខេត្ត"],
  phnom_penh: ["Phnom Penh", "ភ្នំពេញ"],
};

function KindCell({ row }: { row: Row }) {
  const { l } = useLanguage();
  const kind = kindOf(row);
  if (kind === "unit") {
    const type = unitTypeOf(row);
    return (
      <>
        {l(
          type
            ? UNIT_LABEL[type]
            : ["Toub / Shop (not set)", "តូប / ហាង (មិនទាន់កំណត់)"],
        )}
      </>
    );
  }
  if (kind === "area") {
    const type = areaTypeOf(row);
    return (
      <>
        {l(
          type
            ? AREA_LABEL[type]
            : [
                "Province / Phnom Penh (not set)",
                "ខេត្ត / ភ្នំពេញ (មិនទាន់កំណត់)",
              ],
        )}
      </>
    );
  }
  const label = KIND_LABEL[kind];
  return <>{label ? l(label as [string, string]) : kind}</>;
}

const LEVEL_LABEL: Record<number, [string, string]> = {
  1: ["Level 1", "កម្រិត ១"],
  2: ["Level 2", "កម្រិត ២"],
  3: ["Level 3", "កម្រិត ៣"],
  4: ["Level 4", "កម្រិត ៤"],
};

function OrganizationNameCell({ row }: { row: Row }) {
  const { rows } = useCollection("branches");
  const byId = new Map(rows.map((item) => [String(item.id), item]));
  const depth = depthOf(row, byId);
  return (
    <>
      {depth > 0 && (
        <span className="tree-mark" aria-hidden="true">
          └
        </span>
      )}
      {String(row.nameKm ?? "")}
    </>
  );
}

function LevelCell({ row }: { row: Row }) {
  const { l } = useLanguage();
  const { rows } = useCollection("branches");
  const byId = new Map(rows.map((item) => [String(item.id), item]));
  const level = Math.min(depthOf(row, byId) + 1, 4);
  const tone = ["primary", "info", "warning", "success"][level - 1];
  const label = LEVEL_LABEL[level] ?? LEVEL_LABEL[4];
  return <span className={`label label-${tone}`}>{l(label)}</span>;
}

function WarehousePriceGroupCell({ row }: { row: Row }) {
  const { l } = useLanguage();
  const { rows: branches } = useCollection("branches");
  const { rows: catalogs } = useCollection("areaCatalogs");
  const shop = isShopWarehouse(row, branches);
  const fromArea = areaPriceGroupFor(row, branches, catalogs);
  const group = effectivePriceGroup(row, branches, catalogs);
  return (
    <>
      {group || "—"}
      {shop && fromArea && (
        <>
          {" "}
          <span className="label label-info">
            {l(["From Area", "ពីតំបន់"])}
          </span>
        </>
      )}
    </>
  );
}

function PriceGroupNameCell({ row }: { row: Row }) {
  const { l } = useLanguage();
  const { rows: catalogs } = useCollection("areaCatalogs");
  return (
    <>
      {String(row.name ?? "")}{" "}
      {isAreaPriceGroup(String(row.name ?? ""), catalogs) && (
        <span className="label label-info">
          {l(["Area · locked", "តំបន់ · ចាក់សោ"])}
        </span>
      )}
    </>
  );
}

function CatalogSummaryCell({ row }: { row: Row }) {
  const { l } = useLanguage();
  const { rows: catalogs } = useCollection("areaCatalogs");
  const { rows: branches } = useCollection("branches");
  const itemCount = (catalog?: Row) =>
    Array.isArray(catalog?.items) ? catalog.items.length : 0;
  if (kindOf(row) === "area") {
    const count = itemCount(catalogFor(catalogs, String(row.id)));
    return count ? (
      <>{`${count} ${l(["products", "ទំនិញ"])}`}</>
    ) : (
      <span className="muted">—</span>
    );
  }
  if (kindOf(row) === "unit") {
    const areas = branches.filter(
      (branch) =>
        kindOf(branch) === "area" &&
        String(branch.parentId ?? "") === String(row.id),
    );
    if (!areas.length) return <span className="muted">—</span>;
    const setCount = areas.filter(
      (area) => itemCount(catalogFor(catalogs, String(area.id))) > 0,
    ).length;
    return (
      <>{`${setCount}/${areas.length} ${l(["areas set", "តំបន់កំណត់"])}`}</>
    );
  }
  return <span className="muted">—</span>;
}

const settings = (
  def: Omit<ResourceDef, "rowActions"> & {
    rowActions?: ResourceDef["rowActions"];
  },
): ResourceDef => ({ rowActions: "icons", ...def });

const text = (value: unknown) => String(value ?? "").trim();

/** Mirrors CrudController::priceGroupInUse so a refused delete never leaves a pending change. */
function priceGroupInUse(name: string): boolean {
  const wanted = text(name);
  if (!wanted) return false;
  if (getRows("warehouses").some((row) => text(row.priceGroup) === wanted))
    return true;
  if (getRows("customers").some((row) => text(row.priceGroup) === wanted))
    return true;
  if (
    getRows("areaCatalogs").some(
      (row) => text(row.priceGroup ?? row.price_group) === wanted,
    )
  )
    return true;
  return getProducts().some(
    (product) =>
      (product.prices ?? []).some((row) => row.group === wanted) ||
      (product.promotions ?? []).some((row) => row.group === wanted) ||
      product.promotion?.group === wanted,
  );
}

export const settingResources: ResourceDef[] = [
  settings({
    id: "settings/organization",
    collection: "branches",
    title: ["Organization Structure", "រចនាសម្ព័ន្ធអង្គភាព"],
    noun: ["Organization", "អង្គភាព"],
    icon: "building",
    filterRows: (row) => !isSellingBranch(row),
    columns: [
      col("nameKm", "Name (Khmer)", "ឈ្មោះ (ខ្មែរ)", undefined, {
        filter: false,
        render: (row) => <OrganizationNameCell row={row} />,
      }),
      col("name", "Name", "ឈ្មោះ", undefined, {
        filter: "text",
        filterValue: (row) => `${row.name ?? ""} ${row.nameKm ?? ""}`,
      }),
      col("level", "Level", "កម្រិត", undefined, {
        filter: false,
        render: (row) => <LevelCell row={row} />,
      }),
      col("kind", "Kind", "ប្រភេទកម្រិត", undefined, {
        filter: "chips",
        value: (row) => {
          const kind = kindOf(row);
          if (kind === "unit") return unitTypeOf(row) || "unit";
          if (kind === "area") return areaTypeOf(row) || "area";
          return kind;
        },
        render: (row) => <KindCell row={row} />,
      }),
      col("catalog", "Products & Prices", "ទំនិញ និងតម្លៃ", undefined, {
        filter: false,
        render: (row) => <CatalogSummaryCell row={row} />,
      }),
    ],
    detailsLabel: (row, l) =>
      kindOf(row) === "unit"
        ? l(["Set products for Areas", "កំណត់ទំនិញឱ្យតំបន់"])
        : l(["View products & prices", "មើលទំនិញ និងតម្លៃ"]),
    detailsSize: "xl",
    showDetails: (row) => kindOf(row) === "unit" || kindOf(row) === "area",
    detailsTitle: (row, l) =>
      `${
        kindOf(row) === "unit"
          ? l(["Set products for Areas", "កំណត់ទំនិញឱ្យតំបន់"])
          : l(["View products & prices", "មើលទំនិញ និងតម្លៃ"])
      } · ${String(row.nameKm || row.name || "")}`,
    details: (row, controls) => (
      <AreaCatalogPanel
        node={row}
        onAddArea={
          controls.openAdd
            ? (unit) =>
                controls.openAdd!({
                  kind: "area",
                  areaType: "province",
                  parentId: String(unit.id),
                })
            : undefined
        }
      />
    ),
    orderRows: treeOrder,
    indentOf: (row, all) =>
      depthOf(row, new Map(all.map((item) => [String(item.id), item]))),
    canDelete: (row) =>
      !getRows("branches").some(
        (item) => String(item.parentId ?? "") === String(row.id),
      ),
    fields: [
      required("kind", "Kind", "ប្រភេទកម្រិត", {
        type: "select",
        options: (["company", "unit", "area"] as const).map((kind) => [
          kind,
          KIND_LABEL[kind],
        ]),
        default: "company",
      }),
      required("unitType", "Unit Type", "ប្រភេទកម្រិត២", {
        type: "select",
        options: [
          ["toub", UNIT_LABEL.toub],
          ["shop", UNIT_LABEL.shop],
        ],
        showIf: (values) => kindOf({ kind: values.kind }) === "unit",
      }),
      required("areaType", "Area Type", "ប្រភេទកម្រិត៣", {
        type: "select",
        options: [
          ["province", AREA_LABEL.province],
          ["phnom_penh", AREA_LABEL.phnom_penh],
        ],
        showIf: (values) => kindOf({ kind: values.kind }) === "area",
      }),
      field("parentId", "Parent", "ឪពុកម្តាយ", {
        type: "select",
        emptyLabel: ["None (top level)", "គ្មាន (កម្រិតកំពូល)"],
        collection: {
          name: "branches",
          field: "id",
          labelField: "name",
          plainLabel: true,
          filter: (row, values) => {
            const expected = PARENT_KIND[kindOf({ kind: values.kind })];
            return !!expected && kindOf(row) === expected;
          },
        },
      }),
      required("nameKm", "Name (Khmer)", "ឈ្មោះ (ខ្មែរ)"),
      required("name", "Name", "ឈ្មោះ"),
    ],
    prepare: (values, existing) => {
      const kind = kindOf({ kind: values.kind });
      if (kind === "branch") {
        return {
          error: [
            "Choose Company, Unit or Area.",
            "សូមជ្រើស ក្រុមហ៊ុន ឬ តូប/ហាង ឬ ខេត្ត/ភ្នំពេញ។",
          ],
        };
      }
      const rows = getRows("branches");
      const unitType = kind === "unit" ? unitTypeOf({ unitType: values.unitType }) : "";
      if (kind === "unit" && !unitType) {
        return {
          error: [
            "Choose the Unit type: Toub or Shop.",
            "សូមជ្រើសប្រភេទកម្រិត២៖ តូប ឬ ហាង។",
          ],
        };
      }
      const areaType = kind === "area" ? areaTypeOf({ areaType: values.areaType }) : "";
      if (kind === "area" && !areaType) {
        return {
          error: [
            "Choose the Area type: Province or Phnom Penh.",
            "សូមជ្រើសប្រភេទកម្រិត៣៖ ខេត្ត ឬ ភ្នំពេញ។",
          ],
        };
      }
      const name = String(values.name ?? "").trim();
      const duplicateName = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          name !== "" &&
          String(row.name ?? "").trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicateName) {
        return {
          error: [
            `The name ${name} is already used. Use a different name.`,
            `ឈ្មោះ ${name} មានប្រើរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      const parentId =
        kind === "company" ? "" : String(values.parentId ?? "").trim();
      const expected = PARENT_KIND[kind];
      if (expected) {
        const parent = rows.find((row) => String(row.id) === parentId);
        if (!parent || kindOf(parent) !== expected) {
          const parentLabel = KIND_LABEL[expected];
          return {
            error: [
              `A ${KIND_LABEL[kind][0]} must belong under a ${parentLabel[0]}.`,
              `${KIND_LABEL[kind][1]} ត្រូវស្ថិតនៅក្រោម ${parentLabel[1]}។`,
            ],
          };
        }
        if (
          existing &&
          (String(existing.id) === parentId ||
            descendantIds(String(existing.id), rows).includes(parentId))
        ) {
          return {
            error: [
              "A branch cannot be moved under itself or its own child.",
              "មិនអាចផ្លាស់សាខាទៅក្រោមខ្លួនឯង ឬកូនរបស់វាបានទេ។",
            ],
          };
        }
      }
      return {
        values: {
          ...values,
          kind,
          unitType: kind === "unit" ? unitType : "",
          areaType: kind === "area" ? areaType : "",
          parentId,
          warehouse: "",
        },
      };
    },
  }),
  settings({
    id: "settings/branches",
    collection: "branches",
    title: ["Branches", "សាខា"],
    noun: ["Shop Branch", "សាខា (ហាង)"],
    icon: "chart",
    filterRows: isSellingBranch,
    canDelete: (row) => {
      const name = String(row.name ?? "").trim().toLowerCase();
      return (
        !getRows("branches").some(
          (item) => String(item.parentId ?? "") === String(row.id),
        ) &&
        !getRows("warehouses").some(
          (item) =>
            String(item.branchId ?? item.branch_id ?? "") === String(row.id) ||
            (String(item.name ?? "") !== "" &&
              String(item.name ?? "") === String(row.warehouse ?? "")),
        ) &&
        !getRows("users").some(
          (item) => String(item.branch ?? "").trim().toLowerCase() === name,
        )
      );
    },
    columns: [
      col("nameKm", "Branch Name (Khmer)", "ឈ្មោះសាខា (ខ្មែរ)", undefined, {
        filter: false,
      }),
      col("name", "Branch Name", "ឈ្មោះសាខា", undefined, {
        filter: "text",
        filterValue: (row) => `${row.name ?? ""} ${row.nameKm ?? ""}`,
      }),
      col("area", "Area", "ខេត្ត / តំបន់", undefined, {
        filter: "chips",
        value: (row) =>
          getRows("branches").find(
            (item) => String(item.id) === String(row.parentId),
          )?.name ?? "",
      }),
      col("vat", "VAT Number", "លេខ VAT"),
      col("phone", "Phone", "ទូរស័ព្ទ"),
      col("email", "Email Address", "អ៊ីមែល"),
      col("warehouse", "Warehouse", "ឃ្លាំង", undefined, { filter: "chips" }),
      col("city", "City", "ទីក្រុង", undefined, { filter: "chips" }),
      col("country", "Country", "ប្រទេស", undefined, { filter: "chips" }),
    ],
    fields: [
      field("logo", "Logo", "ឡូហ្គោ", {
        type: "image",
        imageFolder: "business-branch-images",
        full: true,
      }),
      field("parentId", "Area (Parent)", "ខេត្ត / តំបន់ (ឪពុកម្តាយ)", {
        type: "select",
        emptyLabel: ["None (unassigned)", "គ្មាន (មិនទាន់បានកំណត់)"],
        collection: {
          name: "branches",
          field: "id",
          labelField: "name",
          plainLabel: true,
          filter: (row) => kindOf(row) === "area",
        },
      }),
      required("nameKm", "Name (Khmer)", "ឈ្មោះ (ខ្មែរ)"),
      required("name", "Name", "ឈ្មោះ"),
      // One shop branch = one warehouse: the POS and stock forms use it.
      field("warehouse", "Warehouse (shop branches)", "ឃ្លាំង (សាខាហាង)", {
        type: "select",
        emptyLabel: ["None", "គ្មាន"],
        collection: { name: "warehouses", field: "name" },
      }),
      field("vat", "VAT Number", "លេខ VAT"),
      field("phone", "Phone", "ទូរស័ព្ទ", { type: "tel" }),
      field("email", "Email Address", "អ៊ីមែល", { type: "email" }),
      field("address", "Address", "អាសយដ្ឋាន"),
      field("city", "City", "ទីក្រុង"),
      field("country", "Country", "ប្រទេស", { default: "Cambodia" }),
      field("prefix", "Invoice Prefix", "បុព្វបទវិក្កយបត្រ"),
      field("invoiceFooter", "Invoice Footer", "អក្សរខាងក្រោមវិក្កយបត្រ", {
        type: "textarea",
        full: true,
      }),
    ],
    prepare: (values, existing) => {
      const kind = "branch";
      const rows = getRows("branches");
      const name = String(values.name ?? "").trim();
      const duplicateName = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          name !== "" &&
          String(row.name ?? "").trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicateName) {
        return {
          error: [
            `The name ${name} is already used. Use a different name.`,
            `ឈ្មោះ ${name} មានប្រើរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      const parentId = String(values.parentId ?? "").trim();
      if (parentId) {
        const parent = rows.find((row) => String(row.id) === parentId);
        if (!parent || kindOf(parent) !== "area") {
          return {
            error: [
              "A shop branch must belong under an Area.",
              "សាខា (ហាង) ត្រូវស្ថិតនៅក្រោម ខេត្ត / ភ្នំពេញ។",
            ],
          };
        }
      }
      const warehouse = String(values.warehouse ?? "").trim();
      if (!warehouse) {
        return {
          error: [
            "A shop branch needs a warehouse.",
            "សាខា (ហាង) ត្រូវមានឃ្លាំង។",
          ],
        };
      }
      const taken = rows.find(
        (row) =>
          row.id !== existing?.id &&
          kindOf(row) === "branch" &&
          String(row.warehouse) === warehouse,
      );
      return taken
        ? {
            error: [
              `${warehouse} already belongs to the branch ${String(taken.name)}. Each branch needs its own warehouse.`,
              `${warehouse} ជាឃ្លាំងរបស់សាខា ${String(taken.name)} រួចហើយ។ សាខានីមួយៗត្រូវមានឃ្លាំងផ្ទាល់ខ្លួន។`,
            ],
          }
        : { values: { ...values, kind, parentId, warehouse } };
    },
  }),
  settings({
    id: "settings/warehouses",
    collection: "warehouses",
    title: ["Warehouses", "ឃ្លាំង"],
    noun: ["Warehouse", "ឃ្លាំង"],
    icon: "building",
    columns: [
      col("code", "Code", "កូដ"),
      col("name", "Name", "ឈ្មោះ"),
      col("priceGroup", "Price Group", "ក្រុមតម្លៃ", undefined, {
        render: (row) => <WarehousePriceGroupCell row={row} />,
      }),
      col("phone", "Phone", "ទូរស័ព្ទ"),
      col("email", "Email", "អ៊ីមែល"),
      col("address", "Address", "អាសយដ្ឋាន"),
    ],
    fields: [
      required("code", "Code", "កូដ"),
      required("name", "Name", "ឈ្មោះ"),
      // No Branch here: a branch picks its warehouse in Settings → Branches,
      // which links the two (one place for the link).
      // Shop warehouses follow their Area catalog: show the effective group
      // read-only with the place to change it, instead of hiding the field.
      field("priceGroup", "Price Group", "ក្រុមតម្លៃ", {
        type: "select",
        collection: { name: "priceGroups", field: "name" },
        readOnly: (values, record) => {
          void values;
          return !record || isShopWarehouse(record, getRows("branches"));
        },
        display: (values, record) => {
          void values;
          if (!record) return "—";
          return effectivePriceGroup(
            record,
            getRows("branches"),
            getRows("areaCatalogs"),
          );
        },
        badge: (values, record) => {
          void values;
          if (!record) return ["Automatic", "ស្វ័យប្រវត្តិ"];
          return areaPriceGroupFor(
            record,
            getRows("branches"),
            getRows("areaCatalogs"),
          )
            ? ["From Area", "ពីតំបន់"]
            : ["", ""];
        },
        hint: (values, record) => {
          void values;
          if (!record)
            return [
              "Not chosen by hand. Once linked to a shop in Settings → Branches, Price Group comes from the shop's Area catalog automatically.",
              "មិនជ្រើសដោយដៃទេ។ ពេលភ្ជាប់ជាមួយហាងនៅ Settings → Branches រួច Price Group នឹងយកពីកាតាឡុកតំបន់របស់ហាងនោះដោយស្វ័យប្រវត្តិ។",
            ];
          const branches = getRows("branches");
          if (!isShopWarehouse(record, branches)) return ["", ""];
          const fromArea = areaPriceGroupFor(
            record,
            branches,
            getRows("areaCatalogs"),
          );
          return fromArea
            ? [
                "From the Area catalog. Change it in Organization → Level 2 → Area → Products & Prices.",
                "មកពីកាតាឡុកតំបន់។ ប្តូរនៅ Organization → កម្រិត២ → Area → Products & Prices។",
              ]
            : [
                "Follows the Area catalog automatically. Until it is set, the old price group is kept here.",
                "ប្រើតាមកាតាឡុកតំបន់ដោយស្វ័យប្រវត្តិ។ បើតំបន់មិនទាន់កំណត់ទេ វាប្រើក្រុមតម្លៃចាស់ដដែល។",
              ];
        },
      }),
      field("phone", "Phone", "ទូរស័ព្ទ", { type: "tel" }),
      field("email", "Email", "អ៊ីមែល", { type: "email" }),
      field("address", "Address", "អាសយដ្ឋាន", { full: true }),
    ],
    prepare: (values, existing) => {
      const rows = getRows("warehouses");
      const code = String(values.code ?? "").trim();
      if (!code) {
        return {
          error: ["Enter a warehouse code.", "សូមបញ្ចូលកូដឃ្លាំង។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          String(row.code ?? "").trim().toLowerCase() === code.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Warehouse code ${code} already exists. Use a different code.`,
            `កូដឃ្លាំង ${code} មានប្រើរួចហើយ។ សូមប្រើកូដផ្សេង។`,
          ],
        };
      }
      return { values: { ...values, code } };
    },
  }),
  settings({
    id: "settings/categories",
    collection: "categories",
    title: ["Categories", "ប្រភេទមុខទំនិញ"],
    noun: ["Category", "ប្រភេទ"],
    icon: "folder",
    rowActions: "menu",
    initialSort: { key: "name" },
    canDelete: (row) => {
      const name = String(row.name ?? "").trim().toLowerCase();
      return !getRows("categories").some(
        (item) =>
          String(item.id) !== String(row.id) &&
          String(item.parent ?? "").trim().toLowerCase() === name,
      );
    },
    columns: [
      col("code", "Category Code", "កូដប្រភេទ"),
      col("name", "Category Name", "ឈ្មោះប្រភេទ"),
      col("parent", "Parent Category", "ប្រភេទមេ"),
    ],
    fields: [
      required("code", "Category Code", "កូដប្រភេទ"),
      required("name", "Category Name", "ឈ្មោះប្រភេទ"),
      field("parent", "Parent Category", "ប្រភេទមេ", {
        type: "select",
        collection: { name: "categories", field: "name" },
      }),
    ],
    prepare: (values, existing) => {
      const rows = getRows("categories");
      const code = String(values.code ?? "").trim();
      const name = String(values.name ?? "").trim();
      const parent = String(values.parent ?? "").trim();
      if (!code) {
        return {
          error: ["Enter a category code.", "សូមបញ្ចូលកូដប្រភេទ។"],
        };
      }
      if (!name) {
        return {
          error: ["Enter a category name.", "សូមបញ្ចូលឈ្មោះប្រភេទ។"],
        };
      }
      const duplicateCode = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          String(row.code ?? "").trim().toLowerCase() === code.toLowerCase(),
      );
      if (duplicateCode) {
        return {
          error: [
            `Category code ${code} already exists. Use a different code.`,
            `កូដប្រភេទ ${code} មានប្រើរួចហើយ។ សូមប្រើកូដផ្សេង។`,
          ],
        };
      }
      const duplicateName = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          String(row.name ?? "").trim().toLowerCase() === name.toLowerCase(),
      );
      if (duplicateName) {
        return {
          error: [
            `Category name ${name} already exists. Use a different name.`,
            `ឈ្មោះប្រភេទ ${name} មានរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      if (parent) {
        const newName = name.toLowerCase();
        const oldName = existing
          ? String(existing.name ?? "").trim().toLowerCase()
          : "";
        let current = parent;
        const seen = new Set<string>();
        while (current) {
          const key = current.toLowerCase();
          if (key === newName || (oldName && key === oldName)) {
            return {
              error: [
                "A category cannot be placed under itself or its own subcategory.",
                "មិនអាចដាក់ប្រភេទនេះនៅក្រោមខ្លួនឯង ឬប្រភេទរងរបស់វាបានទេ។",
              ],
            };
          }
          if (seen.has(key)) break;
          seen.add(key);
          const parentRow = rows.find(
            (row) =>
              String(row.name ?? "").trim().toLowerCase() === key,
          );
          current = parentRow ? String(parentRow.parent ?? "").trim() : "";
        }
      }
      return { values: { ...values, code, name, parent } };
    },
  }),
  settings({
    id: "settings/units",
    collection: "units",
    title: ["Units", "ឯកតា"],
    noun: ["Unit", "ឯកតា"],
    icon: "wrench",
    initialSort: { key: "code" },
    columns: [
      col("code", "Unit Code", "កូដឯកតា"),
      col("name", "Unit Name", "ឈ្មោះឯកតា"),
      col("baseUnit", "Base Unit", "ឯកតាមូលដ្ឋាន"),
      col("operator", "Operator", "ប្រមាណវិធី"),
      col("value", "Operation Value", "តម្លៃប្រមាណវិធី"),
    ],
    fields: [
      required("code", "Unit Code", "កូដឯកតា"),
      required("name", "Unit Name", "ឈ្មោះឯកតា"),
      field("baseUnit", "Base Unit", "ឯកតាមូលដ្ឋាន", {
        type: "select",
        collection: { name: "units", field: "code" },
      }),
      field("operator", "Operator", "ប្រមាណវិធី", {
        type: "select",
        options: [
          ["*", ["Multiply (*)", "គុណ (*)"]],
          ["/", ["Divide (/)", "ចែក (/)"]],
        ],
      }),
      field("value", "Operation Value", "តម្លៃប្រមាណវិធី", { type: "number" }),
    ],
    prepare: (values, existing) => {
      const rows = getRows("units");
      const code = text(values.code);
      const name = text(values.name);
      if (!code) {
        return {
          error: ["Enter a unit code.", "សូមបញ្ចូលកូដឯកតា។"],
        };
      }
      if (!name) {
        return {
          error: ["Enter a unit name.", "សូមបញ្ចូលឈ្មោះឯកតា។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.code).toLowerCase() === code.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Unit code ${code} already exists. Use a different code.`,
            `កូដឯកតា ${code} មានប្រើរួចហើយ។ សូមប្រើកូដផ្សេង។`,
          ],
        };
      }
      return { values: { ...values, code, name } };
    },
  }),
  settings({
    id: "settings/brands",
    collection: "brands",
    title: ["Brands", "ម៉ាក"],
    noun: ["Brand", "ម៉ាក"],
    icon: "list",
    columns: [col("code", "Code", "កូដ"), col("name", "Name", "ឈ្មោះ")],
    fields: [
      required("code", "Code", "កូដ"),
      required("name", "Name", "ឈ្មោះ"),
    ],
    prepare: (values, existing) => {
      const rows = getRows("brands");
      const code = text(values.code);
      const name = text(values.name);
      if (!code) {
        return {
          error: ["Enter a brand code.", "សូមបញ្ចូលកូដម៉ាក។"],
        };
      }
      if (!name) {
        return {
          error: ["Enter a brand name.", "សូមបញ្ចូលឈ្មោះម៉ាក។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.name).toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Brand name ${name} already exists. Use a different name.`,
            `ឈ្មោះម៉ាក ${name} មានរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      return { values: { ...values, code, name } };
    },
  }),
  settings({
    id: "settings/customer-groups",
    collection: "customerGroups",
    title: ["Customer Groups", "ក្រុមអតិថិជន"],
    noun: ["Customer Group", "ក្រុមអតិថិជន"],
    icon: "users",
    columns: [
      col("name", "Name", "ឈ្មោះ"),
      col("percentage", "Percentage", "ភាគរយ", "number"),
    ],
    fields: [
      required("name", "Name", "ឈ្មោះ"),
      required("percentage", "Percentage (+/-)", "ភាគរយ (+/-)", {
        type: "number",
        default: 0,
      }),
    ],
    prepare: (values, existing) => {
      const rows = getRows("customerGroups");
      const name = text(values.name);
      if (!name) {
        return {
          error: ["Enter a customer group name.", "សូមបញ្ចូលឈ្មោះក្រុមអតិថិជន។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.name).toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Customer group ${name} already exists. Use a different name.`,
            `ក្រុមអតិថិជន ${name} មានរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      const percentage = Number(values.percentage);
      if (!Number.isFinite(percentage)) {
        return {
          error: [
            "Enter a percentage as a number.",
            "សូមបញ្ចូលភាគរយជាលេខ។",
          ],
        };
      }
      return { values: { ...values, name, percentage } };
    },
  }),
  settings({
    id: "settings/price-groups",
    collection: "priceGroups",
    title: ["Price Groups", "ក្រុមតម្លៃ"],
    noun: ["Price Group", "ក្រុមតម្លៃ"],
    icon: "dollar",
    columns: [
      col("name", "Name", "ឈ្មោះ", undefined, {
        render: (row) => <PriceGroupNameCell row={row} />,
      }),
    ],
    fields: [required("name", "Name", "ឈ្មោះ")],
    // Area catalogs own their price group; edit those from Organization.
    canManageRow: (row) =>
      !isAreaPriceGroup(String(row.name ?? ""), getRows("areaCatalogs")),
    canDelete: (row) => !priceGroupInUse(String(row.name ?? "")),
    prepare: (values, existing) => {
      const rows = getRows("priceGroups");
      const name = text(values.name);
      if (!name) {
        return {
          error: ["Enter a price group name.", "សូមបញ្ចូលឈ្មោះក្រុមតម្លៃ។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.name).toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Price group ${name} already exists. Use a different name.`,
            `ក្រុមតម្លៃ ${name} មានរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      if (
        existing &&
        name !== text(existing.name) &&
        priceGroupInUse(text(existing.name))
      ) {
        return {
          error: [
            "This price group is still used by products, warehouses, customers, prices or area catalogs, so it cannot be renamed. Create a new group instead.",
            "ក្រុមតម្លៃនេះនៅក្នុងការប្រើប្រាស់ដោយទំនិញ ឃ្លាំង អតិថិជន តម្លៃ ឬកាតាឡុកតំបន់ ដូច្នេះមិនអាចប្ដូរឈ្មោះបានទេ។ សូមបង្កើតក្រុមថ្មីជំនួសវិញ។",
          ],
        };
      }
      return { values: { ...values, name } };
    },
    // Prices are set here for every product at once, not one product at a time.
    detailsLabel: ["Set prices", "កំណត់តម្លៃ"],
    detailsTitle: (row, l) =>
      `${l(["Prices", "តម្លៃ"])} · ${String(row.name)}`,
    details: (row, { close }) => (
      <PriceGroupPrices group={String(row.name)} onClose={close} />
    ),
  }),
  settings({
    id: "settings/payment-terms",
    collection: "paymentTerms",
    title: ["Payment Terms", "លក្ខខណ្ឌទូទាត់"],
    noun: ["Payment Term", "លក្ខខណ្ឌទូទាត់"],
    icon: "link",
    initialSort: { key: "dueDays" },
    columns: [
      col("description", "Description", "ការពិពណ៌នា"),
      col("dueDays", "Due Day", "ថ្ងៃកំណត់", "number", { align: "left" }),
      col("dueDayDiscount", "Due Day Discount", "ថ្ងៃបញ្ចុះតម្លៃ", "number", {
        align: "left",
      }),
      col("discount", "Discount", "បញ្ចុះតម្លៃ"),
    ],
    fields: [
      required("description", "Description", "ការពិពណ៌នា"),
      required("dueDays", "Due Day", "ថ្ងៃកំណត់", {
        type: "number",
        default: 0,
      }),
      field("dueDayDiscount", "Due Day Discount", "ថ្ងៃបញ្ចុះតម្លៃ", {
        type: "number",
        default: 0,
      }),
      field("discount", "Discount", "បញ្ចុះតម្លៃ", { default: "0 Percentage" }),
    ],
    prepare: (values, existing) => {
      const rows = getRows("paymentTerms");
      const description = text(values.description);
      if (!description) {
        return {
          error: [
            "Enter a payment term description.",
            "សូមបញ្ចូលការពិពណ៌នាលក្ខខណ្ឌទូទាត់។",
          ],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.description).toLowerCase() === description.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Payment term ${description} already exists. Use a different description.`,
            `លក្ខខណ្ឌទូទាត់ ${description} មានរួចហើយ។ សូមប្រើការពិពណ៌នាផ្សេង។`,
          ],
        };
      }
      const dueDays = Number(values.dueDays ?? 0);
      const dueDayDiscount = Number(values.dueDayDiscount ?? 0);
      if (!Number.isInteger(dueDays) || dueDays < 0) {
        return {
          error: [
            "Due day must be a whole number, 0 or more.",
            "ថ្ងៃកំណត់ត្រូវតែជាចំនួនគត់ ចាប់ពី ០ ឡើងទៅ។",
          ],
        };
      }
      if (!Number.isInteger(dueDayDiscount) || dueDayDiscount < 0) {
        return {
          error: [
            "Due day discount must be a whole number, 0 or more.",
            "ថ្ងៃបញ្ចុះតម្លៃត្រូវតែជាចំនួនគត់ ចាប់ពី ០ ឡើងទៅ។",
          ],
        };
      }
      return {
        values: { ...values, description, dueDays, dueDayDiscount },
      };
    },
  }),
  settings({
    id: "settings/currencies",
    collection: "currencies",
    title: ["Currencies", "រូបិយប័ណ្ណ"],
    noun: ["Currency", "រូបិយប័ណ្ណ"],
    icon: "money",
    columns: [
      col("code", "Currency Code", "កូដរូបិយប័ណ្ណ"),
      col("name", "Currency Name", "ឈ្មោះរូបិយប័ណ្ណ"),
      col("rate", "Exchange Rate (៛)", "អត្រាប្ដូរប្រាក់ (៛)", "number", {
        align: "left",
      }),
    ],
    fields: [
      required("code", "Currency Code", "កូដរូបិយប័ណ្ណ"),
      required("name", "Currency Name", "ឈ្មោះរូបិយប័ណ្ណ"),
      required(
        "rate",
        "Exchange Rate (riel per unit)",
        "អត្រាប្ដូរប្រាក់ (រៀលក្នុងមួយឯកតា)",
        { type: "number" },
      ),
    ],
    prepare: (values, existing) => {
      const rows = getRows("currencies");
      const code = text(values.code);
      const name = text(values.name);
      if (!code) {
        return {
          error: ["Enter a currency code.", "សូមបញ្ចូលកូដរូបិយប័ណ្ណ។"],
        };
      }
      if (!name) {
        return {
          error: ["Enter a currency name.", "សូមបញ្ចូលឈ្មោះរូបិយប័ណ្ណ។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.code).toLowerCase() === code.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Currency code ${code} already exists. Use a different code.`,
            `កូដរូបិយប័ណ្ណ ${code} មានប្រើរួចហើយ។ សូមប្រើកូដផ្សេង។`,
          ],
        };
      }
      const rate = Number(values.rate);
      if (!Number.isFinite(rate) || rate <= 0) {
        return {
          error: [
            "Exchange rate must be greater than 0.",
            "អត្រាប្ដូរប្រាក់ត្រូវតែធំជាង ០។",
          ],
        };
      }
      return { values: { ...values, code, name, rate } };
    },
  }),
  settings({
    id: "settings/tax-rates",
    collection: "taxRates",
    title: ["Tax Rates", "អត្រាពន្ធ"],
    noun: ["Tax Rate", "អត្រាពន្ធ"],
    icon: "percent",
    columns: [
      col("name", "Name", "ឈ្មោះ"),
      col("code", "Code", "កូដ"),
      col("rate", "Tax Rate", "អត្រាពន្ធ", "number", { align: "center" }),
      col("type", "Type", "ប្រភេទ"),
    ],
    fields: [
      required("name", "Name", "ឈ្មោះ"),
      required("code", "Code", "កូដ"),
      required("rate", "Tax Rate", "អត្រាពន្ធ", { type: "number" }),
      required("type", "Type", "ប្រភេទ", {
        type: "select",
        options: [
          ["Percentage", ["Percentage", "ភាគរយ"]],
          ["Fixed", ["Fixed", "ថេរ"]],
        ],
      }),
    ],
    prepare: (values, existing) => {
      const rows = getRows("taxRates");
      const name = text(values.name);
      const code = text(values.code);
      if (!name) {
        return {
          error: ["Enter a tax rate name.", "សូមបញ្ចូលឈ្មោះអត្រាពន្ធ។"],
        };
      }
      if (!code) {
        return {
          error: ["Enter a tax rate code.", "សូមបញ្ចូលកូដអត្រាពន្ធ។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.name).toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `Tax rate ${name} already exists. Use a different name.`,
            `អត្រាពន្ធ ${name} មានរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      const rate = Number(values.rate);
      if (!Number.isFinite(rate) || rate < 0) {
        return {
          error: [
            "Tax rate must be 0 or more.",
            "អត្រាពន្ធត្រូវតែចាប់ពី ០ ឡើងទៅ។",
          ],
        };
      }
      const type = text(values.type);
      if (type !== "Percentage" && type !== "Fixed") {
        return {
          error: ["Choose Percentage or Fixed.", "សូមជ្រើស ភាគរយ ឬ ថេរ។"],
        };
      }
      return { values: { ...values, name, code, rate, type } };
    },
  }),
  settings({
    id: "settings/group-permissions",
    collection: "userGroups",
    title: ["User Groups", "ក្រុមអ្នកប្រើប្រាស់"],
    noun: ["Group", "ក្រុម"],
    icon: "lock",
    rowActions: "menu",
    menuItems: (row, { navigate, l }) => [
      {
        icon: "key",
        label: l(["Change Permissions", "កែសិទ្ធិ"]),
        onClick: () => navigate(`/settings/group-permissions/edit/${row.id}`),
      },
    ],
    columns: [
      col("name", "Group Name", "ឈ្មោះក្រុម"),
      col("description", "Group Description", "ការពិពណ៌នា"),
    ],
    fields: [
      required("name", "Group Name", "ឈ្មោះក្រុម"),
      required("description", "Group Description", "ការពិពណ៌នា"),
    ],
    canDelete: (row) => {
      const isOwner =
        Boolean(row.isOwner ?? row.is_owner) ||
        text(row.name).toLowerCase() === "owner";
      if (isOwner) return false;
      const names = [text(row.name), text(row.description)].filter(Boolean);
      return !getRows("users").some(
        (user) =>
          (text(row.id) !== "" && String(user.groupId ?? "") === String(row.id)) ||
          names.includes(text(user.group)),
      );
    },
    prepare: (values, existing) => {
      const rows = getRows("userGroups");
      const name = text(values.name);
      const description = text(values.description);
      if (!name) {
        return {
          error: ["Enter a group name.", "សូមបញ្ចូលឈ្មោះក្រុម។"],
        };
      }
      if (name.length > 60) {
        return {
          error: [
            "Group name must be 60 characters or less.",
            "ឈ្មោះក្រុមត្រូវមាន ៦០ តួអក្សរ ឬតិចជាង។",
          ],
        };
      }
      if (!description) {
        return {
          error: ["Enter a group description.", "សូមបញ្ចូលការពិពណ៌នាក្រុម។"],
        };
      }
      const duplicate = rows.find(
        (row) =>
          String(row.id) !== String(existing?.id ?? "") &&
          text(row.name).toLowerCase() === name.toLowerCase(),
      );
      if (duplicate) {
        return {
          error: [
            `User group ${name} already exists. Use a different name.`,
            `ក្រុមអ្នកប្រើប្រាស់ ${name} មានរួចហើយ។ សូមប្រើឈ្មោះផ្សេង។`,
          ],
        };
      }
      return { values: { ...values, name, description } };
    },
  }),
  settings({
    id: "settings/printers",
    collection: "printers",
    title: ["Printers", "ម៉ាស៊ីនបោះពុម្ព"],
    noun: ["Printer", "ម៉ាស៊ីនបោះពុម្ព"],
    icon: "print",
    columns: [
      col("title", "Title", "ចំណងជើង"),
      col("type", "Type", "ប្រភេទ"),
      col("profile", "Profile", "ទម្រង់"),
      col("path", "Path", "ផ្លូវ"),
      col("ip", "IP Address", "អាសយដ្ឋាន IP"),
      col("port", "Port", "ច្រក"),
    ],
    fields: [
      required("title", "Title", "ចំណងជើង"),
      required("type", "Type", "ប្រភេទ", {
        type: "select",
        options: [
          ["network", ["Network", "បណ្ដាញ"]],
          ["windows", ["Windows", "Windows"]],
          ["linux", ["Linux", "Linux"]],
        ],
      }),
      required("profile", "Profile", "ទម្រង់", {
        type: "select",
        options: [
          ["simple", ["Simple", "សាមញ្ញ"]],
          ["default", ["Default", "លំនាំដើម"]],
        ],
      }),
      field("path", "Path", "ផ្លូវ"),
      field("ip", "IP Address", "អាសយដ្ឋាន IP"),
      field("port", "Port", "ច្រក", { default: "9100" }),
    ],
  }),
];
