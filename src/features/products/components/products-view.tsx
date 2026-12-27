"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Box } from "@/components/ui/box";
import { ActionMenu } from "@/components/ui/action-menu";
import { confirmAction } from "@/components/ui/confirm";
import { DataTable, type Column } from "@/components/ui/data-table";
import { Select } from "@/components/ui/select";
import { useCollection } from "@/data/collections";
import { useLanguage, type Label } from "@/i18n";
import { downloadText, toCsv } from "@/lib/csv";
import { exportMoney, formatMoney, moneyHeader } from "@/lib/format";
import { notify } from "@/lib/toast";
import { CSV_COLUMNS, deleteProduct, openProductDialog } from "../actions";
import { categoryLabel } from "../labels";
import {
  rememberProductsScroll,
  useRestoreProductsScroll,
} from "../list-scroll";
import { activePrice, promotionActive } from "../promotion";
import {
  isLowStock,
  productCost,
  productStock,
  productUnit,
  useProducts,
} from "../store";
import type { Product } from "../types";
import { useWarehouseStock } from "../warehouse-stock";
import { usePermissions } from "@/features/settings/permissions";
import {
  allowedProductIdsForWarehouse,
  areaForWarehouse,
  effectivePriceGroup,
} from "@/features/settings/branch-tree";

export function ProductsView() {
  const { l, t, language } = useLanguage();
  const router = useRouter();
  const { products } = useProducts();
  const unit = (product: Product) => productUnit(product);
  useRestoreProductsScroll();
  // "" = All Warehouses; otherwise the quantity column shows that warehouse.
  const [picked, setWarehouse] = useState("");
  // Users without "See all branches" only see warehouses in their scope.
  const { warehouseNames, can } = usePermissions();
  const warehouses = useCollection("warehouses").rows;
  const branches = useCollection("branches").rows;
  const areaCatalogs = useCollection("areaCatalogs").rows;
  const allowedWarehouses =
    warehouseNames === null
      ? warehouses
      : warehouses.filter((row) => warehouseNames.includes(String(row.name)));
  const lockedWarehouse =
    warehouseNames !== null && allowedWarehouses.length === 1
      ? String(allowedWarehouses[0].name)
      : null;
  const warehouse = lockedWarehouse ?? picked;
  const inWarehouse = useWarehouseStock(
    warehouse || (warehouseNames !== null ? warehouseNames : null),
  );
  const warehouseRow = warehouses.find((row) => String(row.name) === warehouse);
  // Effective price group: the Area catalog first, then the warehouse value.
  const priceGroup = effectivePriceGroup(warehouseRow, branches, areaCatalogs);
  const shopArea = areaForWarehouse(warehouseRow, branches);
  const areaId = shopArea ? String(shopArea.id) : undefined;
  // A shop warehouse only shows the products its Area catalog allows.
  const allowedIds = warehouse
    ? allowedProductIdsForWarehouse(warehouseRow, branches, areaCatalogs)
    : null;
  const visibleProducts = allowedIds
    ? products.filter((product) => allowedIds.includes(String(product.id)))
    : products;
  const sellingPrice = (product: Product) =>
    (product.prices ?? []).find((row) => row.group === priceGroup)?.price ||
    product.price;
  const quantity = (product: Product) =>
    inWarehouse ? (inWarehouse.get(product.id) ?? 0) : productStock(product);

  const columns: Column<Product>[] = [
    {
      key: "image",
      label: ["Image", "រូបភាព"],
      type: "image",
      sortable: false,
    },
    { key: "sku", label: ["Code", "កូដ"] },
    { key: "name", label: ["Name", "ឈ្មោះ"] },
    {
      key: "type",
      label: ["Type", "ប្រភេទទំនិញ"],
      value: (product) => product.type ?? "standard",
    },
    {
      key: "category",
      label: ["Category", "ប្រភេទ"],
      value: (product) => categoryLabel(product.category, language),
    },
    { key: "unit", label: ["Unit", "ឯកតា"], value: unit },
    // Only for groups with "Product Cost".
    ...(can("products.cost")
      ? [
          {
            key: "cost",
            label: ["Cost", "ថ្លៃដើម"] as Label,
            type: "money" as const,
            value: productCost,
          },
        ]
      : []),
    {
      key: "price",
      label: ["Price", "តម្លៃ"],
      type: "money",
      // While a promotion is live, show the promo price with the normal
      // price struck through, matching the POS screen.
      render: (product) => {
        const price = sellingPrice(product);
        return promotionActive(product, undefined, priceGroup, areaId) ? (
          <>
            <s className="muted">{formatMoney(price)}</s>{" "}
            {formatMoney(
              activePrice(
                { ...product, price },
                undefined,
                priceGroup,
                areaId,
              ),
            )}
          </>
        ) : (
          formatMoney(price)
        );
      },
    },
    {
      key: "quantity",
      label: ["Quantity", "បរិមាណ"],
      type: "qty",
      value: quantity,
      unit,
    },
    {
      key: "alertQuantity",
      label: ["Alert Quantity", "បរិមាណព្រមាន"],
      type: "qty",
      value: (product) => product.alertQuantity ?? 0,
    },
  ];

  return (
    <Box
      icon="barcode"
      title={
        warehouse
          ? `${l(["Products", "មុខទំនិញ"])} (${warehouse})`
          : l(["Products (All Warehouses)", "មុខទំនិញ (គ្រប់ឃ្លាំង)"])
      }
      intro={t.tableIntro}
      actions={[
        {
          icon: "fileExcel",
          label: t.exportCsv,
          onClick: () =>
            downloadText(
              "choronai-products.csv",
              toCsv([
                CSV_COLUMNS.map((name) =>
                  name === "Cost"
                    ? can("products.cost")
                      ? moneyHeader("Cost")
                      : ""
                    : name === "Price"
                      ? moneyHeader("Price")
                      : name,
                ),
                ...visibleProducts.map((product) => [
                  product.name,
                  product.sku,
                  product.category,
                  productUnit(product),
                  can("products.cost") ? exportMoney(productCost(product)) : "",
                  exportMoney(sellingPrice(product)),
                  quantity(product),
                  product.alertQuantity ?? 0,
                ]),
              ]),
            ),
        },
        ...(can("products.add")
          ? [
              {
                icon: "plus" as const,
                label: t.add,
                onClick: () => router.push("/inventory/products/add"),
              },
            ]
          : []),
        {
          icon: "clock",
          label: t.history,
          onClick: () => openProductDialog({ kind: "history" }),
        },
      ]}
    >
      <DataTable
        columns={columns}
        rows={visibleProducts}
        initialSort={{ key: "name" }}
        viewKey="inventory-products"
        toolbar={
          !lockedWarehouse && (
            <div className="warehouse-picker">
              <Select
                ariaLabel={t.warehouse}
                searchPlaceholder={`${t.searchLabel}…`}
                value={warehouse}
                options={[
                  { value: "", label: l(["All Warehouses", "គ្រប់ឃ្លាំង"]) },
                  ...allowedWarehouses.map((row) => ({
                    value: String(row.name),
                    label: String(row.name),
                  })),
                ]}
                onChange={setWarehouse}
              />
            </div>
          )
        }
        rowClassName={(product) => (isLowStock(product) ? "row-warning" : "")}
        onRowClick={(product) =>
          openProductDialog({ kind: "details", product })
        }
        actions={(product) => (
          <ActionMenu
            items={[
              {
                icon: "file",
                label: l(["Product Details", "ព័ត៌មានលម្អិត"]),
                onClick: () => openProductDialog({ kind: "details", product }),
              },
              ...(can("products.edit")
                ? [
                    {
                      icon: "edit" as const,
                      label: t.edit,
                      onClick: () => {
                        rememberProductsScroll();
                        router.push(`/inventory/products/edit/${product.id}`);
                      },
                    },
                  ]
                : []),
              {
                icon: "clock",
                label: t.history,
                onClick: () =>
                  openProductDialog({ kind: "history", productId: product.id }),
              },
              ...(can("products.delete")
                ? [
                    {
                      icon: "trash" as const,
                      label: l(["Delete Product", "លុបមុខទំនិញ"]),
                      danger: true,
                      onClick: async () => {
                        if (
                          await confirmAction(
                            t.confirmDeleteOne.replace("{item}", product.name),
                          )
                        ) {
                          deleteProduct(product.id);
                          notify(t.deleted);
                        }
                      },
                    },
                  ]
                : []),
            ]}
          />
        )}
      />
      <p className="help-note">{t.oldInvoice}</p>
    </Box>
  );
}
