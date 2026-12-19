import { getRows, useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import { PriceGroupPrices } from "@/features/products/components/price-group-prices";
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
  }),
  settings({
    id: "settings/categories",
    collection: "categories",
    title: ["Categories", "ប្រភេទមុខទំនិញ"],
    noun: ["Category", "ប្រភេទ"],
    icon: "folder",
    rowActions: "menu",
    initialSort: { key: "name" },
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
