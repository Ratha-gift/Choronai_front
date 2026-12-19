"use client";
import { Fragment, useMemo, useState } from "react";
import { Box } from "@/components/ui/box";
import { NativeSelect } from "@/components/ui/select";
import { useCollection } from "@/data/collections";
import type { LineItem } from "@/data/types";
import { categoryLabel } from "@/features/products/labels";
import { productCost, productUnit } from "@/features/products/store";
import type { Product } from "@/features/products/types";
import {
  useBranchTitle,
  usePermissions,
} from "@/features/settings/permissions";
import { useLanguage } from "@/i18n";
import { downloadText, toCsv } from "@/lib/csv";
import {
  exportMoney,
  formatMoney,
  formatNumber,
  moneyHeader,
  toNumber,
} from "@/lib/format";
import { useReportData } from "./use-report-data";
import {
  branchUnitArea,
  isSellingBranch,
  type AreaType,
  type UnitType,
} from "@/features/settings/branch-tree";

type Line = {
  productId: string;
  name: string;
  code: string;
  type: string;
  category: string;
  subCategory: string;
  unit: string;
  sold: number;
  gross: number;
  discount: number;
  cost: number;
};

type Filters = {
  from: string;
  to: string;
  branch: string;
  unitType: UnitType | "";
  areaType: AreaType | "";
  category: string;
  product: string;
  cashier: string;
};

const NO_FILTERS: Filters = {
  from: "",
  to: "",
  branch: "",
  unitType: "",
  areaType: "",
  category: "",
  product: "",
  cashier: "",
};

/** Discount given on one sale line (percent or riel), never above the line. */
function lineDiscount(line: LineItem) {
  const subtotal = line.price * line.quantity;
  const discount = line.productDiscount;
  if (!discount) return 0;
  const amount = discount.percent
    ? (subtotal * toNumber(discount.value)) / 100
    : toNumber(discount.value);
  return Math.min(subtotal, Math.max(0, amount));
}

/** Cost of one unit; a combo without its own cost costs its parts. */
function unitCost(product: Product | undefined, byId: Map<string, Product>) {
  if (!product) return 0;
  const own = productCost(product);
  if (own > 0 || product.type !== "combo") return own;
  return (product.comboItems ?? []).reduce(
    (sum, item) =>
      sum +
      productCost(byId.get(item.productId) ?? ({} as Product)) * item.quantity,
    0,
  );
}

/**
 * Sold products grouped by category: quantity sold, unit price, discount,
 * cost, sales and net profit, with a subtotal per category and a grand
 * total. `type` keeps only simple (stocked) or combo products.
 */
export function ProductSalesReport({ type }: { type?: "simple" | "combo" }) {
  const { l, t, language } = useLanguage();
  const branchTitle = useBranchTitle();
  const { can, branchNames } = usePermissions();
  const { sales, saleReturns, products } = useReportData();
  const allBranches = useCollection("branches").rows;
  const branches = allBranches.filter(
    (row) =>
      isSellingBranch(row) &&
      (branchNames === null || branchNames.includes(String(row.name ?? ""))),
  );
  const lockBranch = branchNames !== null && branches.length <= 1;
  const branchTypes = useMemo(
    () =>
      new Map(
        allBranches
          .filter(isSellingBranch)
          .map((row) => [
            String(row.name ?? ""),
            branchUnitArea(row, allBranches),
          ]),
      ),
    [allBranches],
  );
  const showCost = can("products.cost");
  const [formOpen, setFormOpen] = useState(false);
  const [draft, setDraft] = useState<Filters>(NO_FILTERS);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [closed, setClosed] = useState<Set<string>>(new Set());

  const byId = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );
  const cashiers = [...new Set(sales.map((sale) => sale.createdBy))]
    .filter(Boolean)
    .sort();
  const draftBranches = branches.filter((row) => {
    const meta = branchTypes.get(String(row.name ?? "")) ?? {
      unitType: "",
      areaType: "",
    };
    return (
      (!draft.unitType || meta.unitType === draft.unitType) &&
      (!draft.areaType || meta.areaType === draft.areaType)
    );
  });

  const groups = useMemo(() => {
    const term = filters.product.trim().toLowerCase();
    const matchesBranch = (branch: unknown) => {
      if (!filters.unitType && !filters.areaType) return true;
      const meta = branchTypes.get(String(branch ?? ""));
      if (!meta) return false;
      if (filters.unitType && meta.unitType !== filters.unitType) return false;
      if (filters.areaType && meta.areaType !== filters.areaType) return false;
      return true;
    };
    const lines = new Map<string, Line>();
    for (const sale of sales) {
      const day = String(sale.date).slice(0, 10);
      if (filters.from && day < filters.from) continue;
      if (filters.to && day > filters.to) continue;
      if (filters.branch && sale.branch !== filters.branch) continue;
      if (!matchesBranch(sale.branch)) continue;
      if (filters.cashier && sale.createdBy !== filters.cashier) continue;
      for (const item of sale.items) {
        const product = byId.get(item.productId);
        const isCombo = product?.type === "combo";
        if (type && (type === "combo") !== isCombo) continue;
        // Search a product by its name or code.
        if (
          term &&
          !`${product?.name ?? item.name} ${product?.sku ?? item.code}`
            .toLowerCase()
            .includes(term)
        )
          continue;
        const category = String(product?.category ?? "Other");
        if (filters.category && category !== filters.category) continue;
        const line = lines.get(item.productId) ?? {
          productId: item.productId,
          name: product?.name ?? item.name,
          code: product?.sku ?? item.code,
          type: product?.type ?? "standard",
          category,
          subCategory: product?.subCategory ?? "",
          unit: item.unit || (product ? productUnit(product) : ""),
          sold: 0,
          gross: 0,
          discount: 0,
          cost: 0,
        };
        line.sold += item.quantity;
        line.gross += item.price * item.quantity;
        line.discount += lineDiscount(item);
        // The cost saved with the sale, not today's cost of the product.
        line.cost += (item.cost || unitCost(product, byId)) * item.quantity;
        lines.set(item.productId, line);
      }
    }
    // Returned goods cancel their quantity, money and cost.
    for (const row of saleReturns) {
      const day = String(row.date).slice(0, 10);
      if (filters.from && day < filters.from) continue;
      if (filters.to && day > filters.to) continue;
      if (filters.branch && row.branch !== filters.branch) continue;
      if (!matchesBranch(row.branch)) continue;
      if (filters.cashier && row.createdBy !== filters.cashier) continue;
      for (const item of row.items) {
        const line = lines.get(item.productId);
        if (!line) continue;
        const returned = item.price * item.quantity;
        const before = line.gross;
        line.sold = Math.max(0, line.sold - item.quantity);
        line.gross = Math.max(0, before - returned);
        // A product discount belongs to the goods returned with it, or the
        // line's net (gross − discount) would go past zero.
        if (before > 0) {
          line.discount = Math.max(
            0,
            line.discount - line.discount * Math.min(1, returned / before),
          );
        }
        line.cost = Math.max(
          0,
          line.cost -
            (item.cost || unitCost(byId.get(item.productId), byId)) *
              item.quantity,
        );
      }
    }
    const byCategory = new Map<string, Line[]>();
    for (const line of lines.values())
      byCategory.set(line.category, [
        ...(byCategory.get(line.category) ?? []),
        line,
      ]);
    return [...byCategory.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([category, rows]) => ({
        category,
        rows: rows.sort((a, b) => a.code.localeCompare(b.code)),
      }));
  }, [sales, saleReturns, byId, type, filters, branchTypes]);

  const sum = (rows: Line[], pick: (line: Line) => number) =>
    rows.reduce((total, line) => total + pick(line), 0);
  const unitPrice = (line: Line) => (line.sold ? line.gross / line.sold : 0);
  const net = (line: Line) => line.gross - line.discount;
  const profit = (line: Line) => net(line) - line.cost;
  const allRows = groups.flatMap((group) => group.rows);
  const categories = [
    ...new Set(products.map((product) => String(product.category))),
  ].sort();
  const columns = 7 + (showCost ? 2 : 0);
  const qty = (line: Line) => `${formatNumber(line.sold, 3)}`;
  // A combo's contents, like WeERP: each part and how much of it went out
  // (part quantity per set × sets sold), from the combo as it is set up now.
  const partsOf = (line: Line) =>
    line.type !== "combo"
      ? []
      : (byId.get(line.productId)?.comboItems ?? []).map((item) => {
          const part = byId.get(item.productId);
          return {
            key: item.productId,
            name: part?.name ?? item.productId,
            code: part?.sku ?? "",
            type: part?.type ?? "standard",
            subCategory: part?.subCategory ?? "",
            unit: part ? productUnit(part) : "",
            sold: toNumber(item.quantity) * line.sold,
          };
        });
  const toggle = (category: string) =>
    setClosed((old) => {
      const next = new Set(old);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  const allClosed = groups.length > 0 && closed.size === groups.length;

  const title =
    type === "combo"
      ? l(["Product Sales Report (Combo)", "របាយការណ៍លក់មុខទំនិញ (ឈុត)"])
      : type === "simple"
        ? l(["Product Sales Report (Simple)", "របាយការណ៍លក់មុខទំនិញ (ធម្មតា)"])
        : l(["Product Sales Report", "របាយការណ៍លក់មុខទំនិញ"]);

  const exportCsv = () => {
    const lineRow = (line: Line) => [
      categoryLabel(line.category, language),
      line.name,
      line.code,
      line.type,
      line.subCategory,
      line.sold,
      line.unit,
      line.sold ? exportMoney(line.gross / line.sold) : 0,
      exportMoney(line.discount),
      ...(showCost ? [exportMoney(line.cost)] : []),
      exportMoney(net(line)),
      ...(showCost ? [exportMoney(profit(line))] : []),
    ];
    // Same totals as the table: one row per category, then the grand total.
    const totalsRow = (rows: Line[], label: string) => [
      label,
      "",
      "",
      "",
      "",
      sum(rows, (x) => x.sold),
      "",
      exportMoney(sum(rows, unitPrice)),
      exportMoney(sum(rows, (x) => x.discount)),
      ...(showCost ? [exportMoney(sum(rows, (x) => x.cost))] : []),
      exportMoney(sum(rows, net)),
      ...(showCost ? [exportMoney(sum(rows, profit))] : []),
    ];
    downloadText(
      `${type ? `product-sales-${type}` : "product-sales"}.csv`,
      toCsv([
        [
          l(["Category", "ប្រភេទ"]),
          l(["Product", "មុខទំនិញ"]),
          l(["Code", "កូដ"]),
          l(["Product Type", "ប្រភេទទំនិញ"]),
          l(["Subcategory", "ប្រភេទរង"]),
          l(["Sold", "បានលក់"]),
          l(["Unit", "ឯកតា"]),
          moneyHeader(l(["Unit Price", "តម្លៃឯកតា"])),
          moneyHeader(l(["Discount", "បញ្ចុះតម្លៃ"])),
          ...(showCost ? [moneyHeader(l(["Total Cost", "ថ្លៃដើមសរុប"]))] : []),
          moneyHeader(l(["Total Price", "តម្លៃលក់សរុប"])),
          ...(showCost
            ? [moneyHeader(l(["Net Profit", "ប្រាក់ចំណេញសុទ្ធ"]))]
            : []),
        ],
        ...groups.flatMap((group) => [
          ...group.rows.flatMap((line) => [
            lineRow(line),
            ...partsOf(line).map((part) => [
              categoryLabel(line.category, language),
              `  ${part.name}`,
              part.code,
              part.type,
              part.subCategory,
              part.sold,
              part.unit,
            ]),
          ]),
          totalsRow(
            group.rows,
            `${categoryLabel(group.category, language)} — ${l(["Total", "សរុប"])}`,
          ),
        ]),
        ...(groups.length > 0
          ? [totalsRow(allRows, l(["Grand Total", "សរុបរួម"]))]
          : []),
      ]),
    );
  };

  const amounts = (rows: Line[]) => (
    <>
      <td className="align-right">
        {formatMoney(sum(rows, (x) => x.discount))}
      </td>
      {showCost && (
        <td className="align-right">{formatMoney(sum(rows, (x) => x.cost))}</td>
      )}
      <td className="align-right">{formatMoney(sum(rows, net))}</td>
      {showCost && (
        <td
          className={`align-right ${sum(rows, profit) < 0 ? "text-danger" : ""}`}
        >
          {formatMoney(sum(rows, profit))}
        </td>
      )}
    </>
  );

  return (
    <Box
      icon={type === "combo" ? "layers" : "barcode"}
      title={branchTitle(title)}
      intro={l([
        "Please customize the report below. You can download it as CSV or print it.",
        "សូមកំណត់របាយការណ៍ខាងក្រោម។ អ្នកអាចទាញយកជា CSV ឬបោះពុម្ពបាន។",
      ])}
      actions={[
        {
          icon: "eye",
          label: formOpen
            ? l(["Hide Form", "លាក់ទម្រង់"])
            : l(["Show Form", "បង្ហាញទម្រង់"]),
          onClick: () => setFormOpen((open) => !open),
        },
        { icon: "fileExcel", label: t.exportCsv, onClick: exportCsv },
        { icon: "print", label: t.print, onClick: () => window.print() },
      ]}
    >
      {formOpen && (
        <form
          className="report-form"
          onSubmit={(event) => {
            event.preventDefault();
            setFilters(draft);
          }}
        >
          <label>
            {l(["Start date", "ថ្ងៃចាប់ផ្តើម"])}
            <input
              type="date"
              className="form-control"
              value={draft.from}
              onChange={(event) =>
                setDraft({ ...draft, from: event.target.value })
              }
            />
          </label>
          <label>
            {l(["End date", "ថ្ងៃបញ្ចប់"])}
            <input
              type="date"
              className="form-control"
              value={draft.to}
              onChange={(event) =>
                setDraft({ ...draft, to: event.target.value })
              }
            />
          </label>
          {!lockBranch && (
            <label>
              {l(["Branch", "សាខា"])}
              <NativeSelect
                className="form-control"
                value={draft.branch}
                onChange={(event) =>
                  setDraft({ ...draft, branch: event.target.value })
                }
              >
                <option value="">{l(["All branches", "គ្រប់សាខា"])}</option>
                {draftBranches.map((row) => (
                  <option key={row.id} value={String(row.name)}>
                    {String(row.name)}
                  </option>
                ))}
              </NativeSelect>
            </label>
          )}
          {!lockBranch && (
            <>
              <label>
                {l(["Toub / Shop", "តូប / ហាង"])}
                <NativeSelect
                  className="form-control"
                  value={draft.unitType}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      unitType: event.target.value as Filters["unitType"],
                      branch: "",
                    })
                  }
                >
                  <option value="">{l(["All", "ទាំងអស់"])}</option>
                  <option value="toub">{l(["Toub", "តូប"])}</option>
                  <option value="shop">{l(["Shop", "ហាង"])}</option>
                </NativeSelect>
              </label>
              <label>
                {l(["Province / Phnom Penh", "ខេត្ត / ភ្នំពេញ"])}
                <NativeSelect
                  className="form-control"
                  value={draft.areaType}
                  onChange={(event) =>
                    setDraft({
                      ...draft,
                      areaType: event.target.value as Filters["areaType"],
                      branch: "",
                    })
                  }
                >
                  <option value="">{l(["All", "ទាំងអស់"])}</option>
                  <option value="province">{l(["Province", "ខេត្ត"])}</option>
                  <option value="phnom_penh">
                    {l(["Phnom Penh", "ភ្នំពេញ"])}
                  </option>
                </NativeSelect>
              </label>
            </>
          )}
          <label>
            {l(["Category", "ប្រភេទ"])}
            <NativeSelect
              className="form-control"
              value={draft.category}
              onChange={(event) =>
                setDraft({ ...draft, category: event.target.value })
              }
            >
              <option value="">{l(["All categories", "គ្រប់ប្រភេទ"])}</option>
              {categories.map((name) => (
                <option key={name} value={name}>
                  {categoryLabel(name, language)}
                </option>
              ))}
            </NativeSelect>
          </label>
          <label>
            {l(["Product", "មុខទំនិញ"])}
            <input
              type="search"
              className="form-control"
              placeholder={l(["Name or code", "ឈ្មោះ ឬកូដ"])}
              value={draft.product}
              onChange={(event) =>
                setDraft({ ...draft, product: event.target.value })
              }
            />
          </label>
          <label>
            {l(["Sold by", "លក់ដោយ"])}
            <NativeSelect
              className="form-control"
              value={draft.cashier}
              onChange={(event) =>
                setDraft({ ...draft, cashier: event.target.value })
              }
            >
              <option value="">{l(["Everyone", "ទាំងអស់គ្នា"])}</option>
              {cashiers.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </NativeSelect>
          </label>
          <div className="report-form-buttons">
            <button className="btn btn-primary" type="submit">
              {l(["Submit", "បង្ហាញ"])}
            </button>
            <button
              className="btn btn-default"
              type="button"
              onClick={() => {
                setDraft(NO_FILTERS);
                setFilters(NO_FILTERS);
              }}
            >
              {l(["Reset", "កំណត់ឡើងវិញ"])}
            </button>
          </div>
        </form>
      )}

      {/* Same frame as the other lists: the card fills the screen, only the
          rows scroll, and the header and total stay in place. */}
      <div className="print-area">
        <div className="data-table-wrap">
          <div className="table-responsive">
            <table className="data-table product-sales-report">
              <thead>
                <tr>
                  <th className="group-toggle">
                    <button
                      type="button"
                      className="group-dot"
                      aria-label={l(["Open or close all", "បើក ឬបិទទាំងអស់"])}
                      onClick={() =>
                        setClosed(
                          allClosed
                            ? new Set()
                            : new Set(groups.map((group) => group.category)),
                        )
                      }
                    >
                      {allClosed ? "+" : "−"}
                    </button>
                  </th>
                  <th>{l(["Category » Product", "ប្រភេទ » មុខទំនិញ"])}</th>
                  <th>{l(["Product Type", "ប្រភេទទំនិញ"])}</th>
                  <th>{l(["Subcategory", "ប្រភេទរង"])}</th>
                  <th className="align-right">{l(["Sold", "បានលក់"])}</th>
                  <th className="align-right">
                    {l(["Unit Price", "តម្លៃឯកតា"])}
                  </th>
                  <th className="align-right">
                    {l(["Discount", "បញ្ចុះតម្លៃ"])}
                  </th>
                  {showCost && (
                    <th className="align-right">
                      {l(["Total Cost", "ថ្លៃដើមសរុប"])}
                    </th>
                  )}
                  <th className="align-right">
                    {l(["Total Price", "តម្លៃលក់សរុប"])}
                  </th>
                  {showCost && (
                    <th className="align-right">
                      {l(["Net Profit", "ប្រាក់ចំណេញសុទ្ធ"])}
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {groups.length === 0 && (
                  <tr>
                    <td colSpan={columns + 1} className="no-data">
                      {l(["No sales found.", "រកមិនឃើញការលក់ទេ។"])}
                    </td>
                  </tr>
                )}
                {groups.map((group) => {
                  const open = !closed.has(group.category);
                  return (
                    <Fragment key={group.category}>
                      <tr
                        className="category-row"
                        onClick={() => toggle(group.category)}
                      >
                        <td colSpan={columns + 1}>
                          <span className="group-dot">{open ? "−" : "+"}</span>{" "}
                          <b>{categoryLabel(group.category, language)}</b>
                          {!open && (
                            <span className="muted">
                              {" "}
                              ({group.rows.length} ·{" "}
                              {formatMoney(sum(group.rows, net))})
                            </span>
                          )}
                        </td>
                      </tr>
                      {open &&
                        group.rows.map((line, index) => (
                          <Fragment key={line.productId}>
                            <tr>
                              <td className="align-center">{index + 1}</td>
                              <td>
                                {line.name} - {line.code}
                              </td>
                              <td className="align-center">{line.type}</td>
                              <td>{line.subCategory}</td>
                              <td className="align-right">
                                {qty(line)}{" "}
                                <span className="unit">{line.unit}</span>
                              </td>
                              <td className="align-right">
                                {formatMoney(unitPrice(line))}
                              </td>
                              {amounts([line])}
                            </tr>
                            {partsOf(line).map((part) => (
                              <tr key={part.key} className="combo-part-row">
                                <td />
                                <td>
                                  {part.name}
                                  {part.code && ` - ${part.code}`}
                                </td>
                                <td className="align-center">{part.type}</td>
                                <td>{part.subCategory}</td>
                                <td className="align-right">
                                  {formatNumber(part.sold, 3)}{" "}
                                  <span className="unit">{part.unit}</span>
                                </td>
                                <td colSpan={columns - 4} />
                              </tr>
                            ))}
                          </Fragment>
                        ))}
                      {open && (
                        <tr className="subtotal-row">
                          <td colSpan={5} />
                          <td className="align-right">
                            {formatMoney(sum(group.rows, unitPrice))}
                          </td>
                          {amounts(group.rows)}
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              {groups.length > 0 && (
                <tfoot>
                  <tr className="totals-row">
                    <td colSpan={4} className="align-center">
                      {t.total}
                    </td>
                    <td className="align-right">
                      {formatNumber(
                        sum(allRows, (x) => x.sold),
                        3,
                      )}
                    </td>
                    <td className="align-right">
                      {formatMoney(sum(allRows, unitPrice))}
                    </td>
                    {amounts(allRows)}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>
      </div>
    </Box>
  );
}
