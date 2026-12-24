"use client";
import { NativeSelect } from "@/components/ui/select";
import { currentUsername } from "@/lib/auth";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Icon } from "@/components/icons";
import { Box } from "@/components/ui/box";
import { Field, FormGrid, NumberInput } from "@/components/ui/fields";
import { confirmAction } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/modal";
import { addRow, getRows, setRows, useCollection } from "@/data/collections";
import type { LineItem, Transaction } from "@/data/types";
import {
  adjustStock,
  productCost,
  productStock,
  stockAt,
  productUnit,
  useProducts,
} from "@/features/products/store";
import { useSettings } from "@/features/settings/store";
import { useLanguage, type Label } from "@/i18n";
import {
  currencySymbol,
  formatDate,
  formatMoney,
  formatNumber,
  fromTyped,
  localDateTime,
  nextReference,
  toNumber,
  toTyped,
} from "@/lib/format";
import { notify } from "@/lib/toast";
import {
  KINDS,
  lineDelta,
  appliedStock,
  APPROVED_STATUSES,
  canReceiveTransfer,
  statusMovesStock,
  type TransactionKind,
} from "./kinds";
import { canPerform } from "@/lib/permissions";
import { usesLaravel } from "@/lib/sync";
import { reverseSalePoints } from "@/features/pos/loyalty";
import { warehouseOfBranch } from "@/features/settings/branches";
import { usePermissions } from "@/features/settings/permissions";
import { isSellingBranch } from "@/features/settings/branch-tree";

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Order tax option that keeps the saved amount when editing. */
const KEEP_TAX = "__saved";

const currentStockLabel: Label = ["Current Stock", "ស្តុកបច្ចុប្បន្ន"];
const stockAfterLabel: Label = ["Balance", "សមតុល្យ"];

export function TransactionForm({
  kind: kindId,
  recordId,
}: {
  kind: TransactionKind;
  /** Edit this saved record instead of adding a new one. */
  recordId?: string;
}) {
  const kind = KINDS[kindId];
  // Stock adjustments show the stock now and the stock after saving.
  const isAdjust = kind.price === "none";
  const { l, t } = useLanguage();
  const router = useRouter();
  const requestedIssue = useSearchParams().get("issue") ?? "";
  const [settings] = useSettings("system");
  const { products } = useProducts();
  const records = useCollection(kind.collection);
  const sources = useCollection<Transaction>(kind.source ?? "sales");
  const parties = useCollection(
    kind.party === "customer" ? "customers" : "suppliers",
  );
  const branches = useCollection("branches");
  const warehouses = useCollection("warehouses");
  const taxRates = useCollection("taxRates");
  const issues = useCollection<Transaction>("stockIssues");
  const receives = useCollection<Transaction>("stockReceives");
  const remainingItems = (issue: Transaction) =>
    issue.items
      .map((line) => ({
        ...line,
        quantity: round(
          line.quantity -
            receives.rows
              .filter((row) => row.transferId === issue.id)
              .flatMap((row) => row.items)
              .filter((item) => item.productId === line.productId)
              .reduce((sum, item) => sum + item.quantity, 0),
        ),
      }))
      .filter((line) => line.quantity > 0);
  const requestedTransfer = issues.rows.find(
    (row) => row.id === requestedIssue && canReceiveTransfer(row),
  );
  const existing = recordId
    ? (records.rows.find((row) => row.id === recordId) as
        Transaction | undefined)
    : undefined;

  // Users without "See all branches" work inside their branch scope.
  const {
    branch: ownBranch,
    warehouse: ownWarehouse,
    branchNames,
    warehouseNames,
  } = usePermissions();
  const lockedBranch =
    branchNames !== null && branchNames.length === 1 ? branchNames[0] : "";
  const lockedWarehouse =
    warehouseNames !== null && warehouseNames.length === 1
      ? warehouseNames[0]
      : "";
  const startBranch = ownBranch ?? String(settings.defaultBranch ?? "");
  const fresh = () => ({
    date: localDateTime(),
    reference: nextReference(
      String(settings[kind.prefixSetting] ?? ""),
      records.rows.length,
    ),
    referenceTo: "",
    branch: startBranch,
    toBranch: "",
    toWarehouse: "",
    transferId: "",
    warehouse:
      ownWarehouse ||
      warehouseOfBranch(startBranch) ||
      String(settings.defaultWarehouse ?? ""),
    party: "",
    status: kind.statuses[0],
    taxRate: "",
    discount: 0,
    shipping: 0,
    paid: 0,
    note: "",
    document: "",
  });
  const fromExisting = (record: Transaction) => ({
    ...fresh(),
    date: localDateTime(new Date(record.date)),
    reference: record.reference,
    referenceTo: record.referenceTo ?? "",
    branch: record.branch ?? "",
    toBranch: record.toBranch ?? "",
    toWarehouse: String(record.toWarehouse ?? ""),
    transferId: String(record.transferId ?? ""),
    warehouse: record.warehouse ?? "",
    party: String(record.customer ?? record.supplier ?? ""),
    // Saved records keep the tax amount, not the rate: keep it unless changed.
    taxRate: toNumber(record.orderTax) > 0 ? KEEP_TAX : "",
    // Older Stock Issues (completed, dispatched, received) were already accepted.
    status: kind.statuses.includes(String(record.status))
      ? String(record.status)
      : kind.statuses.includes("accepted")
        ? "accepted"
        : record.status,
    discount: record.discount,
    shipping: record.shipping,
    paid: record.paid,
    note: record.note ?? "",
    document: String(record.document ?? ""),
  });
  // Unfinished form kept in this browser, so a refresh does not lose it.
  const draftKey = `choronai-form-draft-v1:${kindId}:${recordId ?? requestedTransfer?.id ?? "new"}`;
  const [draft] = useState(() =>
    readDraft<ReturnType<typeof fromExisting>>(draftKey),
  );
  const [form, setForm] = useState(() =>
    draft
      ? {
          ...draft.form,
          // A new record takes the next free reference, not the saved one.
          ...(recordId ? {} : { reference: fresh().reference }),
        }
      : existing
        ? fromExisting(existing)
        : requestedTransfer && kindId === "stock-receive"
          ? {
              ...fresh(),
              transferId: requestedTransfer.id,
              branch: requestedTransfer.toBranch ?? "",
              warehouse: String(requestedTransfer.toWarehouse ?? ""),
              referenceTo: requestedTransfer.reference,
            }
          : fresh(),
  );
  const [items, setItems] = useState<LineItem[]>(() =>
    draft
      ? draft.items
      : existing
        ? existing.items.map((line) => ({ ...line }))
        : requestedTransfer && kindId === "stock-receive"
          ? remainingItems(requestedTransfer)
          : [],
  );
  useEffect(() => {
    try {
      if (items.length)
        sessionStorage.setItem(draftKey, JSON.stringify({ form, items }));
      else sessionStorage.removeItem(draftKey);
    } catch {
      // Storage full or blocked: the form still works, only without a draft.
    }
  }, [draftKey, form, items]);
  // The draft only survives a refresh: leaving the page (unmount) drops it.
  // A refresh unloads the page without running this cleanup.
  useEffect(
    () => () => {
      try {
        sessionStorage.removeItem(draftKey);
      } catch {}
    },
    [draftKey],
  );
  const clearDraft = () => {
    try {
      sessionStorage.removeItem(draftKey);
    } catch {}
  };
  const [search, setSearch] = useState("");
  // An adjustment on a product with several expiry batches asks which batch.
  const [batchPicker, setBatchPicker] = useState<{
    productId: string;
    title: string;
    batches: { expiry: string | null; quantity: number }[];
  } | null>(null);
  // Current quantity of each chosen expiry batch (adjustment / write-off,
  // key "productId|expiry"), so the checks count the batch, not the product.
  const [batchQty, setBatchQty] = useState<Record<string, number>>({});
  const [moreOptions, setMoreOptions] = useState(true);
  const set = (patch: Partial<ReturnType<typeof fresh>>) =>
    setForm((old) => ({ ...old, ...patch }));

  const matches = useMemo(() => {
    const term = search.toLowerCase().trim();
    if (!term) return [];
    return products
      .filter((product) =>
        `${product.sku} ${product.name}`.toLowerCase().includes(term),
      )
      .slice(0, 8);
  }, [products, search]);

  // A Stock Issue with no To Branch throws goods away; the Laravel backend
  // needs the expiry batch each line removes so stock leaves the right batch.
  const batchIssue =
    kindId === "stock-issue" && !form.toBranch && usesLaravel();

  // The batch a line starts from: an expiry change keeps the old batch here
  // so the count stays tied to it instead of the whole product.
  const sourceExpiry = (
    line: Pick<LineItem, "expiry" | "expiryChanged" | "previousExpiry">,
  ) =>
    isAdjust && line.expiryChanged
      ? (line.previousExpiry ?? "")
      : (line.expiry ?? "");

  function addProduct(id: string, expiry?: string | null) {
    const product = products.find((item) => item.id === id);
    if (!product) return;
    const lineExpiry = expiry ?? "";
    const splitBatches = kind.expiry || batchIssue;
    // With expiry batches, a product can appear once per batch in one document.
    const sameLine = (line: LineItem) =>
      line.productId === id &&
      (!splitBatches || sourceExpiry(line) === lineExpiry);
    setItems((old) =>
      old.some(sameLine)
        ? old.map((line) =>
            sameLine(line)
              ? {
                  ...line,
                  quantity: round(line.quantity + 1),
                  ...(batchIssue ? { batchExact: true } : {}),
                }
              : line,
          )
        : [
            ...old,
            {
              productId: product.id,
              code: product.sku,
              name: product.name,
              unit: productUnit(product),
              // An adjustment starts at no change, so the Quantity box shows the
              // current stock to count from (not current + 1); other kinds add 1.
              quantity: kind.price === "none" ? 0 : 1,
              price:
                kind.price === "cost" ? productCost(product) : product.price,
              ...(splitBatches ? { expiry: lineExpiry } : {}),
              ...(batchIssue ? { batchExact: true } : {}),
              ...(kind.price === "none" ? { type: "addition" as const } : {}),
            },
          ],
    );
    setSearch("");
  }

  /**
   * Adds a product to the form. An adjustment or write-off needs the batch to
   * change: when the warehouse holds more than one expiry for it, ask which
   * one; a single batch is filled in directly.
   */
  function chooseProduct(id: string) {
    if (!isAdjust && !batchIssue) return addProduct(id);
    const product = products.find((item) => item.id === id);
    const warehouse = warehouses.rows.find(
      (row) => String(row.name) === form.warehouse,
    );
    if (!product) return;
    if (!warehouse) {
      if (batchIssue) {
        notify(
          l(["Select a warehouse first.", "សូមជ្រើសរើសឃ្លាំងជាមុនសិន។"]),
          "error",
        );
        return;
      }

      return addProduct(id);
    }
    setSearch("");
    fetch(`/api/backend/products/${id}/stock-lots`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { lots?: Record<string, unknown>[] } | null) => {
        const batches = (body?.lots ?? [])
          .filter(
            (row) =>
              String(row.warehouseId ?? row.warehouse_id ?? "") ===
              String(warehouse.id),
          )
          .map((row) => ({
            expiry: row.expiry ? String(row.expiry) : null,
            quantity: Number(row.quantity ?? 0),
          }))
          .filter((row) => row.quantity >= 0.0005)
          .sort((a, b) =>
            (a.expiry ?? "9999-12-31").localeCompare(
              b.expiry ?? "9999-12-31",
            ),
          );
        if (batchIssue && !batches.length) {
          notify(
            l([
              "This product has no stock batch in this warehouse.",
              "ទំនិញនេះគ្មានបាច់ស្តុកនៅក្នុងឃ្លាំងនេះទេ។",
            ]),
            "error",
          );
          return;
        }
        setBatchQty((old) => {
          const next = { ...old };
          for (const key of Object.keys(next))
            if (key.startsWith(`${id}|`)) delete next[key];
          for (const batch of batches) {
            next[`${id}|${batch.expiry ?? ""}`] = batch.quantity;
          }

          return next;
        });
        if (batches.length > 1) {
          setBatchPicker({
            productId: id,
            title: `${product.sku} - ${product.name}`,
            batches,
          });
          return;
        }
        addProduct(id, batches[0]?.expiry);
      })
      .catch(() => {
        if (batchIssue) {
          notify(
            l([
              "Could not load this product's expiry batches.",
              "មិនអាចទាញបាច់ថ្ងៃផុតកំណត់របស់ទំនិញនេះបានទេ។",
            ]),
            "error",
          );
          return;
        }
        addProduct(id);
      });
  }

  function loadSource(reference: string) {
    const source = sources.rows.find((row) => row.reference === reference);
    set({
      referenceTo: reference,
      party: String(source?.customer ?? source?.supplier ?? ""),
      ...(source
        ? { branch: source.branch ?? "", warehouse: source.warehouse ?? "" }
        : {}),
    });
    setItems(source ? source.items.map((line) => ({ ...line })) : []);
  }

  // Riel is stored whole: a percentage easily produces a decimal.
  const total = Math.round(
    items.reduce((sum, line) => sum + line.price * line.quantity, 0),
  );
  const rate = toNumber(
    taxRates.rows.find((row) => row.name === form.taxRate)?.rate,
  );
  const rateType = taxRates.rows.find((row) => row.name === form.taxRate)?.type;
  const charges = kind.price !== "none" && kind.charges !== false;
  const discount = charges ? Math.round(toNumber(form.discount)) : 0;
  const orderTax = !charges
    ? 0
    : form.taxRate === KEEP_TAX
      ? Math.round(toNumber(existing?.orderTax))
      : rateType === "Percentage"
        ? Math.round(((total - discount) * rate) / 100)
        : Math.round(rate);
  const shipping = charges ? Math.round(toNumber(form.shipping)) : 0;
  const grandTotal = Math.max(0, total - discount + orderTax + shipping);

  function save() {
    if (
      !branches.rows.some((row) => row.name === form.branch) ||
      !warehouses.rows.some(
        (row) =>
          row.name === form.warehouse &&
          (row.branch || "Central") === form.branch,
      )
    ) {
      notify(
        l([
          "Select a warehouse belonging to this branch.",
          "សូមជ្រើសឃ្លាំងដែលជារបស់សាខានេះ។",
        ]),
        "error",
      );
      return;
    }
    if (kindId === "sale-return") {
      const source = getRows<Transaction>("sales").find(
        (row) => row.reference === form.referenceTo,
      );
      const prior = getRows<Transaction>("saleReturns").filter(
        (row) => row.referenceTo === form.referenceTo,
      );
      if (
        !source ||
        items.some((line) => {
          const sold = source.items
            .filter((item) => item.productId === line.productId)
            .reduce((sum, item) => sum + item.quantity, 0);
          const refunded = prior
            .flatMap((row) => row.items)
            .filter((item) => item.productId === line.productId)
            .reduce((sum, item) => sum + item.quantity, 0);
          return !sold || line.quantity > round(sold - refunded);
        }) ||
        grandTotal >
          source.grandTotal -
            prior.reduce((sum, row) => sum + row.grandTotal, 0)
      ) {
        notify(
          l([
            "Return exceeds the remaining sale quantity or amount.",
            "ការត្រឡប់លើសបរិមាណ ឬទឹកប្រាក់លក់ដែលនៅសល់។",
          ]),
          "error",
        );
        return;
      }
    }
    if (
      existing?.transferId ||
      (existing &&
        kindId === "stock-issue" &&
        receives.rows.some((row) => row.transferId === existing.id))
    ) {
      notify(
        l([
          "A received transfer cannot be edited. Create a correction instead.",
          "មិនអាចកែការផ្ទេរដែលបានទទួលរួចទេ។",
        ]),
        "error",
      );
      return;
    }
    if (
      usesLaravel() &&
      existing &&
      (kindId === "stock-receive" ||
        ((kindId === "stock-issue" || kindId === "adjustment") &&
          existing.status !== "pending"))
    ) {
      notify(
        l([
          "Posted stock documents cannot be edited. Create a new correction instead.",
          "ឯកសារស្តុកដែលបានបញ្ជាក់រួចមិនអាចកែបានទេ។ សូមបង្កើតការកែតម្រូវថ្មីជំនួស។",
        ]),
        "error",
      );
      return;
    }
    if (
      items.some((line) => {
        const movesExpiry = kindId === "adjustment" && !!line.expiryChanged;
        return (
          !Number.isFinite(line.quantity) ||
          (movesExpiry ? line.quantity < 0 : line.quantity <= 0) ||
          !Number.isFinite(line.price) ||
          line.price < 0
        );
      })
    ) {
      notify(
        l([
          "Enter valid positive quantities and prices.",
          "សូមបញ្ចូលបរិមាណ និងតម្លៃត្រឹមត្រូវ។",
        ]),
        "error",
      );
      return;
    }
    if (
      kindId === "stock-issue" &&
      items.some((line) => line.quantity > qoh(line.productId, line))
    ) {
      notify(
        l([
          "Not enough stock in the sending warehouse.",
          "ស្តុកក្នុងឃ្លាំងផ្ញើមិនគ្រប់គ្រាន់។",
        ]),
        "error",
      );
      return;
    }
    if (
      kindId === "adjustment" &&
      form.status === "approved" &&
      items.some((line) => newQoh(line) < 0)
    ) {
      notify(
        l([
          "Approved adjustment cannot create negative stock.",
          "ការកែស្តុកមិនអាចធ្វើឱ្យស្តុកអវិជ្ជមានបានទេ។",
        ]),
        "error",
      );
      return;
    }
    if (
      (APPROVED_STATUSES.includes(form.status) ||
        APPROVED_STATUSES.includes(String(existing?.status))) &&
      !canPerform("stock.approve")
    ) {
      notify(
        l([
          "You do not have permission to approve, accept or reject, or to change an approved record.",
          "អ្នកមិនមានសិទ្ធិអនុម័ត ទទួលយក ឬបដិសេធទេ។",
        ]),
        "error",
      );
      return;
    }
    if (
      kind.toBranch &&
      form.toBranch &&
      (!form.toWarehouse || form.toBranch === form.branch)
    ) {
      notify(
        l([
          "Select a different destination branch and its warehouse.",
          "សូមជ្រើសរើសសាខា និងឃ្លាំងគោលដៅ។",
        ]),
        "error",
      );
      return;
    }
    if (form.transferId) {
      const source = getRows<Transaction>("stockIssues").find(
        (row) => row.id === form.transferId,
      );
      if (
        !source ||
        source.toBranch !== form.branch ||
        source.toWarehouse !== form.warehouse ||
        items.some((line) => {
          const sent = source.items
            .filter((item) => item.productId === line.productId)
            .reduce((sum, item) => sum + item.quantity, 0);
          const received = getRows<Transaction>("stockReceives")
            .filter((row) => row.transferId === source.id)
            .flatMap((row) => row.items)
            .filter((item) => item.productId === line.productId)
            .reduce((sum, item) => sum + item.quantity, 0);
          return !sent || line.quantity > round(sent - received);
        })
      ) {
        notify(
          l([
            "Receipt exceeds the remaining transfer quantity or destination does not match.",
            "បរិមាណទទួលលើសការផ្ទេរ ឬគោលដៅមិនត្រឹមត្រូវ។",
          ]),
          "error",
        );
        return;
      }
    }
    if (!items.length) {
      notify(t.addItemsFirst, "error");
      return;
    }
    if (kind.party && !form.party) {
      notify(t.selectPartyFirst, "error");
      return;
    }
    const paid =
      kind.payment === "keep"
        ? Math.min(toNumber(existing?.paid), grandTotal)
        : kind.payment
          ? Math.round(Math.min(toNumber(form.paid), grandTotal))
          : 0;
    const selectedCustomer =
      kind.party === "customer"
        ? parties.rows.find((row) => String(row.name) === form.party)
        : undefined;
    const customerChanged =
      kind.party === "customer" &&
      !!existing &&
      String(existing.customer ?? "") !== form.party;
    const record: Omit<Transaction, "id"> & Record<string, unknown> = {
      date: new Date(form.date).toISOString(),
      reference: form.reference,
      referenceTo: form.referenceTo || undefined,
      branch: form.branch,
      ...(form.transferId ? { transferId: form.transferId } : {}),
      ...(kind.toBranch ? { toBranch: form.toBranch || undefined } : {}),
      warehouse: form.warehouse,
      ...(kind.toBranch ? { toWarehouse: form.toWarehouse } : {}),
      ...(kind.party === "customer"
        ? {
            customer: form.party,
            customerId: selectedCustomer ? String(selectedCustomer.id) : "",
            ...(customerChanged ? { memberCard: "", memberCardId: "" } : {}),
          }
        : {}),
      ...(kind.party === "supplier" ||
      (kindId === "stock-receive" && form.party && !form.transferId)
        ? { supplier: form.party }
        : {}),
      // Stock adjustments keep the stock on hand before this change, so the
      // detail/print can show Current Stock → Quantity → Balance for good.
      items:
        kindId === "adjustment"
          ? items.map((line) => {
              const {
                expiryChanged: changed,
                previousExpiry: previous,
                ...rest
              } = line;
              return changed
                ? {
                    ...rest,
                    currentStock: qoh(line.productId, line),
                    expiryChanged: true,
                    previousExpiry: previous ?? "",
                  }
                : { ...rest, currentStock: qoh(line.productId, line) };
            })
          : items,
      total,
      orderTax,
      discount,
      shipping,
      grandTotal,
      paid,
      // Editing keeps what was already returned.
      returned: toNumber(existing?.returned),
      balance: grandTotal - paid,
      paymentStatus: paid >= grandTotal ? "paid" : paid > 0 ? "partial" : "due",
      // Editing an accepted transfer keeps "received" / "partial".
      status:
        form.status === "accepted" &&
        ["received", "partial"].includes(String(existing?.status))
          ? String(existing?.status)
          : form.status,
      stockApplied: statusMovesStock(kindId, form.status),
      ...(kindId === "adjustment" && form.status === "approved"
        ? {
            approvedBy: currentUsername(),
            approvedAt: new Date().toISOString(),
          }
        : {}),
      note: form.note,
      createdBy: currentUsername(),
      // Always sent so clearing the box removes a saved document too.
      document: form.document,
    };
    const movesStock = kind.stock !== 0 || kind.price === "none";
    if (existing) {
      // Keep who created it; undo the old stock change, then apply the new one.
      setRows(kind.collection, (rows) =>
        rows.map((row) =>
          row.id === existing.id
            ? { ...row, ...record, createdBy: existing.createdBy }
            : row,
        ),
      );
      if (movesStock)
        adjustStock([
          ...(appliedStock(kindId, existing) ? existing.items : []).map(
            (line) => ({
              productId: line.productId,
              delta: -lineDelta(kind, line),
              location: existing,
            }),
          ),
          ...(record.stockApplied ? items : []).map((line) => ({
            productId: line.productId,
            delta: lineDelta(kind, line),
            location: form,
          })),
        ]);
      notify(t.saved);
      clearDraft();
      router.push(kind.listHref);
      return;
    }
    const savedRecord = addRow(kind.collection, record) as Transaction;
    if (kindId === "sale-return") {
      const source = getRows<Transaction>("sales").find(
        (row) => row.reference === form.referenceTo,
      );
      if (source) reverseSalePoints(source, savedRecord);
    }
    if (movesStock && record.stockApplied)
      adjustStock(
        items.map((line) => ({
          productId: line.productId,
          delta: lineDelta(kind, line),
          location: form,
        })),
      );
    if (form.transferId)
      setRows("stockIssues", (rows) =>
        rows.map((row) => {
          if (row.id !== form.transferId) return row;
          const source = row as Transaction;
          const confirmed = getRows<Transaction>("stockReceives")
            .filter((receipt) => receipt.transferId === source.id)
            .flatMap((receipt) => receipt.items);
          const complete = source.items.every(
            (line) =>
              confirmed
                .filter((item) => item.productId === line.productId)
                .reduce((sum, item) => sum + item.quantity, 0) >= line.quantity,
          );
          return {
            ...row,
            status: complete ? "received" : "partial",
            receivedAt: new Date().toISOString(),
          };
        }),
      );
    if (kind.source && form.referenceTo)
      setRows(kind.source, (rows) =>
        rows.map((row) =>
          row.reference === form.referenceTo
            ? {
                ...row,
                returned: toNumber(row.returned) + grandTotal,
              }
            : row,
        ),
      );
    notify(t.added);
    clearDraft();
    router.push(kind.listHref);
  }

  const priceLabel = kind.price === "cost" ? t.netUnitCost : t.netUnitPrice;
  const qoh = (
    productId: string,
    line?: Pick<
      LineItem,
      | "expiry"
      | "previousExpiry"
      | "expiryChanged"
      | "currentStock"
      | "batchExact"
    >,
  ) => {
    // An adjustment or write-off line for one expiry batch counts that batch only.
    if (
      (isAdjust && line?.expiry !== undefined) ||
      (batchIssue && line?.batchExact)
    ) {
      const known = batchQty[`${productId}|${sourceExpiry(line!)}`];
      if (known !== undefined) return round(known);
      if (line?.currentStock != null) return round(line.currentStock);
    }
    const product = products.find((item) => item.id === productId);
    const now = product ? stockAt(product, form) : 0;
    // When editing, this record's own change is already in the stock.
    const own = (
      existing &&
      appliedStock(kindId, existing) &&
      existing.branch === form.branch &&
      existing.warehouse === form.warehouse
        ? existing.items
        : []
    )
      .filter((line) => line.productId === productId)
      .reduce((sum, line) => sum + lineDelta(kind, line), 0);
    return round(now - own);
  };
  const newQoh = (line: LineItem) =>
    round(
      qoh(line.productId, line) +
        (line.type === "subtraction" ? -line.quantity : line.quantity),
    );
  // An adjustment's lines hold the change, but the footer shows what the
  // Quantity column shows: the counted stock.
  const totalQty = items.reduce(
    (sum, line) => sum + (isAdjust ? newQoh(line) : line.quantity),
    0,
  );

  if (recordId && !existing)
    return (
      <Box icon={kind.icon} title={l(kind.editTitle ?? kind.title)}>
        <p>{t.noDataTable}</p>
      </Box>
    );

  return (
    <Box
      icon={kind.icon}
      title={
        existing
          ? `${l(kind.editTitle ?? kind.title)} (${existing.reference})`
          : l(kind.title)
      }
      intro={t.formIntro}
    >
      <form
        className="transaction-form"
        onSubmit={async (event) => {
          event.preventDefault();
          // A Stock Issue going to no branch means the goods are thrown away.
          if (
            kind.toBranch &&
            !form.toBranch &&
            items.length > 0 &&
            !(await confirmAction(
              l([
                "No To Branch is selected, so these products count as THROWN AWAY: they leave stock and appear in the Waste Report. Continue?",
                "មិនបានជ្រើស ទៅសាខា ទេ ដូច្នេះទំនិញទាំងនេះត្រូវ បោះចោល៖ ស្តុកនឹងត្រូវដក ហើយបង្ហាញក្នុង របាយការណ៍ទំនិញចោល។ បន្តទេ?",
              ]),
            ))
          )
            return;
          save();
        }}
      >
        <FormGrid columns={3}>
          {kindId === "stock-receive" && !existing && (
            <Field label={l(["Receive a transfer", "ទទួលការផ្ទេរ"])}>
              <NativeSelect
                className="form-control"
                value={form.transferId}
                onChange={(event) => {
                  const issue = issues.rows.find(
                    (row) => row.id === event.target.value,
                  );
                  set({
                    transferId: issue?.id ?? "",
                    referenceTo: issue?.reference ?? "",
                    ...(issue
                      ? {
                          branch: issue.toBranch ?? "",
                          warehouse: String(issue.toWarehouse ?? ""),
                        }
                      : {}),
                  });
                  setItems(issue ? remainingItems(issue) : []);
                }}
              >
                <option value="">
                  {l(["Other stock receipt", "ទទួលស្តុកផ្សេង"])}
                </option>
                {issues.rows
                  .filter(
                    (row) =>
                      canReceiveTransfer(row) && remainingItems(row).length,
                  )
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.reference} → {row.toBranch}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
          )}
          <Field label={t.date} required>
            <input
              className="form-control"
              type="datetime-local"
              required
              value={form.date}
              onChange={(event) => set({ date: event.target.value })}
            />
          </Field>
          {kind.source && (
            <Field label={t.saleReference} required>
              <NativeSelect
                className="form-control"
                required
                value={form.referenceTo}
                onChange={(event) => loadSource(event.target.value)}
              >
                <option value="">{t.select}</option>
                {sources.rows.map((row) => (
                  <option key={row.id} value={row.reference}>
                    {row.reference}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          <Field label={t.referenceNo}>
            <input
              className="form-control"
              value={form.reference}
              onChange={(event) => set({ reference: event.target.value })}
            />
          </Field>
          <Field
            label={kind.toBranch ? l(["From Branch", "ពីសាខា"]) : t.branch}
            required
          >
            <NativeSelect
              className="form-control"
              required
              value={form.branch}
              disabled={!!lockedBranch}
              onChange={(event) =>
                set({
                  branch: event.target.value,
                  // The branch's own warehouse comes with it.
                  warehouse:
                    lockedWarehouse ||
                    warehouseOfBranch(event.target.value) ||
                    "",
                  // A branch cannot send to itself.
                  ...(event.target.value === form.toBranch
                    ? { toBranch: "" }
                    : {}),
                })
              }
            >
              {branches.rows
                .filter(
                  (row) =>
                    isSellingBranch(row) &&
                    (branchNames === null ||
                      branchNames.includes(String(row.name))),
                )
                .map((row) => (
                  <option key={row.id}>{String(row.name)}</option>
                ))}
            </NativeSelect>
          </Field>
          {kind.toBranch && (
            <Field label={l(["To Branch", "ទៅសាខា"])}>
              <NativeSelect
                className="form-control"
                value={form.toBranch}
                onChange={async (event) => {
                  const next = event.target.value;
                  if (items.length && !form.toBranch !== !next) {
                    const ok = await confirmAction(
                      l([
                        "Thrown-away lines pick expiry batches, while a branch transfer does not. Switching clears the item list. Continue?",
                        "បន្ទាត់បោះចោលជ្រើសបាច់ថ្ងៃផុតកំណត់ ចំណែកការផ្ទេរទៅសាខាមិនជ្រើសទេ។ ការប្តូរនឹងលុបបញ្ជីទំនិញ។ បន្តទេ?",
                      ]),
                    );
                    if (!ok) return;
                    setItems([]);
                    setBatchPicker(null);
                  }
                  set({ toBranch: next, toWarehouse: "" });
                }}
              >
                <option value="">
                  {l(["No branch: thrown away", "គ្មានសាខា៖ ទំនិញបោះចោល"])}
                </option>
                {branches.rows
                  .filter(
                    (row) =>
                      isSellingBranch(row) &&
                      String(row.name) !== form.branch,
                  )
                  .map((row) => (
                    <option key={row.id}>{String(row.name)}</option>
                  ))}
              </NativeSelect>
            </Field>
          )}
          {kind.toBranch && form.toBranch && (
            <Field label={l(["Destination warehouse", "ឃ្លាំងគោលដៅ"])} required>
              <NativeSelect
                className="form-control"
                required
                value={form.toWarehouse}
                onChange={(event) => set({ toWarehouse: event.target.value })}
              >
                <option value="">{t.select}</option>
                {warehouses.rows
                  // Only warehouses linked to that branch: one with no branch
                  // cannot receive (Laravel finds no destination branch).
                  .filter((row) => row.branch === form.toBranch)
                  .map((row) => (
                    <option key={row.id}>{String(row.name)}</option>
                  ))}
              </NativeSelect>
            </Field>
          )}
          {kindId === "stock-receive" && (
            // The warehouse comes with the branch, so the supplier goes here.
            // A transfer between branches has no supplier.
            <Field label={t.supplier}>
              <NativeSelect
                className="form-control"
                value={form.transferId ? "" : form.party}
                disabled={!!form.transferId}
                onChange={(event) => set({ party: event.target.value })}
              >
                <option value="">{t.selectSupplier}</option>
                {parties.rows.map((row) => (
                  <option key={row.id}>{String(row.name)}</option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {!kind.toBranch && kindId !== "stock-receive" && (
            <Field label={t.warehouse} required>
              <NativeSelect
                className="form-control"
                required
                value={form.warehouse}
                disabled={!!lockedWarehouse}
                onChange={(event) => set({ warehouse: event.target.value })}
              >
                <option value="">{t.select}</option>
                {warehouses.rows
                  .filter(
                    (row) =>
                      (row.branch || "Central") === form.branch &&
                      (warehouseNames === null ||
                        warehouseNames.includes(String(row.name))),
                  )
                  .map((row) => (
                    <option key={row.id}>{String(row.name)}</option>
                  ))}
              </NativeSelect>
            </Field>
          )}
          {kind.statuses.length > 1 && kindId !== "adjustment" && (
            <Field label={t.status} required>
              <NativeSelect
                className="form-control"
                value={form.status}
                onChange={(event) => set({ status: event.target.value })}
              >
                {kind.statuses
                  .filter(
                    (status) =>
                      !APPROVED_STATUSES.includes(status) ||
                      status === form.status ||
                      canPerform("stock.approve"),
                  )
                  .map((status) => (
                    <option key={status} value={status}>
                      {status.charAt(0).toUpperCase() + status.slice(1)}
                    </option>
                  ))}
              </NativeSelect>
            </Field>
          )}
          <Field label={t.attachDocument}>
            <div className="file-input">
              <input
                className="form-control"
                readOnly
                value={form.document}
                tabIndex={-1}
              />
              <label className="btn btn-primary">
                <Icon name="folder" size={14} /> {t.browse}
                <input
                  type="file"
                  hidden
                  onChange={(event) =>
                    set({ document: event.target.files?.[0]?.name ?? "" })
                  }
                />
              </label>
            </div>
          </Field>
        </FormGrid>

        {kind.party && (
          <div className="panel-warning">
            <div className="panel-heading">{t.selectBeforeProducts}</div>
            <div className="panel-body">
              <Field
                label={kind.party === "customer" ? t.customer : t.supplier}
                required
              >
                <NativeSelect
                  className="form-control"
                  required
                  value={form.party}
                  onChange={(event) => set({ party: event.target.value })}
                >
                  <option value="">
                    {kind.party === "customer"
                      ? t.selectCustomer
                      : t.selectSupplier}
                  </option>
                  {parties.rows.map((row) => (
                    <option key={row.id}>{String(row.name)}</option>
                  ))}
                </NativeSelect>
              </Field>
            </div>
          </div>
        )}

        <div className="add-item-bar">
          <span className="add-item-icon">
            <Icon name="barcode" />
          </span>
          <input
            value={search}
            placeholder={t.addProductsToList}
            aria-label={t.addProductsToList}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (matches[0]) chooseProduct(matches[0].id);
              }
            }}
          />
          {search && (
            <ul className="autocomplete-list">
              {matches.length ? (
                matches.map((product) => (
                  <li key={product.id}>
                    <button
                      type="button"
                      onClick={() => chooseProduct(product.id)}
                    >
                      {product.sku} - {product.name}
                    </button>
                  </li>
                ))
              ) : (
                <li className="no-match">{t.noMatch}</li>
              )}
            </ul>
          )}
        </div>

        <label className="form-label">{t.orderItems}</label>
        <div className="table-responsive">
          <table className="data-table compact">
            <thead>
              <tr>
                <th>{t.productCodeName}</th>
                {isAdjust && <th>{l(["Description", "ពិពណ៌នា"])}</th>}
                {isAdjust && <th>{l(currentStockLabel)}</th>}
                {(kind.expiry || batchIssue) && !isAdjust && (
                  <th>{t.expiryDate}</th>
                )}
                {!isAdjust && (
                  <th>
                    {priceLabel} ({currencySymbol()})
                  </th>
                )}
                <th>{t.quantity}</th>
                {!isAdjust && <th>{t.subtotal}</th>}
                {isAdjust && <th>{l(stockAfterLabel)}</th>}
                {kind.expiry && isAdjust && <th>{t.expiryDate}</th>}
                <th className="icon-col">
                  <button
                    type="button"
                    className="th-button"
                    title={t.removeAll}
                    aria-label={t.removeAll}
                    onClick={() => setItems([])}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((line, index) => {
                const change = (patch: Partial<LineItem>) =>
                  setItems((old) =>
                    old.map((item, i) =>
                      i === index ? { ...item, ...patch } : item,
                    ),
                  );
                const expiryCell = batchIssue ? (
                  <td className="cell-input">
                    {line.expiry
                      ? formatDate(line.expiry)
                      : l(["No expiry", "គ្មានកាលកំណត់"])}
                  </td>
                ) : (
                  <td className="cell-input">
                    <input
                      type="date"
                      aria-label={t.expiryDate}
                      value={line.expiry ?? ""}
                      onChange={(event) => {
                        const next = event.target.value;
                        if (!isAdjust) {
                          change({ expiry: next });
                          return;
                        }
                        const source = sourceExpiry(line);
                        if (next === source) {
                          change({
                            expiry: next,
                            expiryChanged: false,
                            previousExpiry: undefined,
                          });
                        } else {
                          change({
                            expiry: next,
                            expiryChanged: true,
                            previousExpiry: source,
                          });
                        }
                      }}
                    />
                  </td>
                );
                return (
                  <tr key={`${line.productId}-${index}`}>
                    <td>
                      {line.code} - {line.name}
                    </td>
                    {isAdjust && (
                      <td className="cell-input">
                        <input
                          aria-label={l(["Description", "ពិពណ៌នា"])}
                          value={line.description ?? ""}
                          onChange={(event) =>
                            change({ description: event.target.value })
                          }
                        />
                      </td>
                    )}
                    {isAdjust && (
                      <td className="align-right qoh-cell">
                        {/* The new stock after the count, updated live. */}
                        {formatNumber(newQoh(line), 3)}{" "}
                        <span className="unit">{line.unit}</span>
                      </td>
                    )}
                    {(kind.expiry || batchIssue) && !isAdjust && expiryCell}
                    {kind.price !== "none" && (
                      <td className="cell-input">
                        <NumberInput
                          min="0"
                          step="any"
                          aria-label={priceLabel}
                          value={toTyped(line.price)}
                          onChange={(next) =>
                            change({ price: fromTyped(next) })
                          }
                        />
                      </td>
                    )}
                    <td className="cell-input qty-col">
                      {isAdjust ? (
                        // Type the counted stock; Balance shows excess / short.
                        <NumberInput
                          min="0"
                          step="any"
                          aria-label={t.quantity}
                          value={newQoh(line)}
                          onChange={(next) => {
                            const delta = round(next - qoh(line.productId, line));
                            change({
                              type: delta < 0 ? "subtraction" : "addition",
                              quantity: Math.abs(delta),
                            });
                          }}
                        />
                      ) : (
                        <NumberInput
                          min="0.001"
                          step="any"
                          aria-label={t.quantity}
                          value={line.quantity}
                          onChange={(next) => change({ quantity: next })}
                        />
                      )}
                    </td>
                    {!isAdjust && (
                      <td className="align-right">
                        {formatMoney(line.price * line.quantity)}
                      </td>
                    )}
                    {isAdjust && (
                      <td className="align-right qty-col">
                        {/* The change as excess (added) or short (removed). */}
                        {line.quantity > 0 ? (
                          <span
                            className={
                              line.type === "subtraction"
                                ? "stock-short"
                                : "stock-excess"
                            }
                          >
                            {line.type === "subtraction"
                              ? l(["Short", "ខ្វះ"])
                              : l(["Excess", "លើស"])}{" "}
                            {formatNumber(line.quantity, 3)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                    {kind.expiry && isAdjust && expiryCell}
                    <td className="icon-col">
                      <button
                        type="button"
                        className="link-danger"
                        aria-label={t.remove}
                        onClick={() =>
                          setItems((old) => old.filter((_, i) => i !== index))
                        }
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
              {items.length === 0 && (
                <tr>
                  <td colSpan={10} className="no-data">
                    {t.noItemsYet}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div className="totals-bar">
          <span>
            {t.items}{" "}
            <b>
              {items.length} ({formatNumber(totalQty, 3)})
            </b>
          </span>
          {kind.price !== "none" && (
            <>
              <span>
                {t.total} <b>{formatMoney(total)}</b>
              </span>
            </>
          )}
          {charges && (
            <>
              <span>
                {t.orderTax} <b>{formatMoney(orderTax)}</b>
              </span>
              <span>
                {t.discount} <b>{formatMoney(discount)}</b>
              </span>
              <span>
                {t.shipping} <b>{formatMoney(form.shipping)}</b>
              </span>
              <span>
                {t.grandTotal} <b>{formatMoney(grandTotal)}</b>
              </span>
            </>
          )}
        </div>

        <label className="checkbox-inline">
          <input
            type="checkbox"
            checked={moreOptions}
            onChange={() => setMoreOptions((value) => !value)}
          />
          {t.moreOptions}
        </label>
        {moreOptions && (
          <FormGrid columns={3}>
            {charges && (
              <>
                <Field label={t.orderTax}>
                  <NativeSelect
                    className="form-control"
                    value={form.taxRate}
                    onChange={(event) => set({ taxRate: event.target.value })}
                  >
                    <option value="">{t.noTax}</option>
                    {toNumber(existing?.orderTax) > 0 && (
                      <option value={KEEP_TAX}>
                        {l(["As saved", "ដូចដែលបានរក្សាទុក"])} (
                        {formatMoney(existing?.orderTax)})
                      </option>
                    )}
                    {taxRates.rows.map((row) => (
                      <option key={row.id}>{String(row.name)}</option>
                    ))}
                  </NativeSelect>
                </Field>
                <Field label={t.discount}>
                  <div className="input-group">
                    <NumberInput
                      className="form-control"
                      min="0"
                      value={toTyped(form.discount)}
                      onChange={(next) => set({ discount: fromTyped(next) })}
                    />
                    <span className="input-group-addon">
                      {currencySymbol()}
                    </span>
                  </div>
                </Field>
                <Field label={t.shipping}>
                  <div className="input-group">
                    <NumberInput
                      className="form-control"
                      min="0"
                      value={toTyped(form.shipping)}
                      onChange={(next) => set({ shipping: fromTyped(next) })}
                    />
                    <span className="input-group-addon">
                      {currencySymbol()}
                    </span>
                  </div>
                </Field>
              </>
            )}
            {kind.payment === true && (
              <Field label={t.amountPaid} hint={formatMoney(grandTotal)}>
                <div className="input-group">
                  <NumberInput
                    className="form-control"
                    min="0"
                    value={toTyped(form.paid)}
                    onChange={(next) => set({ paid: fromTyped(next) })}
                  />
                  <span className="input-group-addon">{currencySymbol()}</span>
                </div>
              </Field>
            )}
            <Field label={t.note} full>
              <textarea
                className="form-control"
                rows={4}
                value={form.note}
                onChange={(event) => set({ note: event.target.value })}
              />
            </Field>
          </FormGrid>
        )}
        <div className="button-row form-actions">
          <button className="btn btn-primary" type="submit">
            {t.submit}
          </button>
          <button
            className="btn btn-danger"
            type="button"
            onClick={() => {
              // Editing: back to the saved values; adding: an empty form.
              clearDraft();
              setForm(existing ? fromExisting(existing) : fresh());
              setItems(
                existing ? existing.items.map((line) => ({ ...line })) : [],
              );
            }}
          >
            {t.reset}
          </button>
        </div>
      </form>

      {batchPicker && (
        <Modal
          open
          size="sm"
          onClose={() => setBatchPicker(null)}
          title={l(["Choose expiry batch", "ជ្រើសបាច់តាមថ្ងៃផុតកំណត់"])}
          intro={
            batchIssue
              ? l([
                  `${batchPicker.title} has more than one expiry batch in this warehouse. Choose the batch to remove.`,
                  `${batchPicker.title} មានបាច់ថ្ងៃផុតកំណត់ច្រើនជាងមួយក្នុងឃ្លាំងនេះ។ សូមជ្រើសបាច់ដែលត្រូវដកចេញ។`,
                ])
              : l([
                  `${batchPicker.title} has more than one expiry batch in this warehouse. Choose the batch this adjustment changes.`,
                  `${batchPicker.title} មានបាច់ថ្ងៃផុតកំណត់ច្រើនជាងមួយក្នុងឃ្លាំងនេះ។ សូមជ្រើសបាច់ដែលត្រូវកែ។`,
                ])
          }
          footer={
            <button
              className="btn btn-default"
              type="button"
              onClick={() => setBatchPicker(null)}
            >
              {t.close}
            </button>
          }
        >
          <div className="batch-picker">
            {batchPicker.batches.map((batch) => (
              <button
                key={batch.expiry ?? "none"}
                className="btn btn-default"
                type="button"
                onClick={() => {
                  addProduct(batchPicker.productId, batch.expiry);
                  setBatchPicker(null);
                }}
              >
                <span>
                  {batch.expiry
                    ? formatDate(batch.expiry)
                    : l([
                        "No expiry recorded",
                        "មិនបានកត់ថ្ងៃផុតកំណត់",
                      ])}
                </span>
                <span>{formatNumber(batch.quantity, 3)}</span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </Box>
  );
}

/** The unfinished form saved for this page, if any. */
function readDraft<F>(key: string): { form: F; items: LineItem[] } | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return saved?.items?.length ? saved : null;
  } catch {
    return null;
  }
}
