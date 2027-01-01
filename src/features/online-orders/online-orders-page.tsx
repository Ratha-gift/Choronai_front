"use client";
import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { Box } from "@/components/ui/box";
import { Field, NumberInput } from "@/components/ui/fields";
import { Modal } from "@/components/ui/modal";
import { Select } from "@/components/ui/select";
import { useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import {
  activePrice,
} from "@/features/products/promotion";
import { productUnit, useProducts } from "@/features/products/store";
import type { Product } from "@/features/products/types";
import {
  allowedProductIdsForWarehouse,
  areaForWarehouse,
  effectivePriceGroup,
  inScope,
} from "@/features/settings/branch-tree";
import { usePermissions } from "@/features/settings/permissions";
import { useLanguage, type Label } from "@/i18n";
import { formatDate, formatMoney, formatNumber, toNumber } from "@/lib/format";
import { useHydrated } from "@/lib/store";
import { notify } from "@/lib/toast";
import {
  ApiError,
  createOnlineOrder,
  type CreateOrderBody,
  type OnlineOrder,
  type OrderChannel,
} from "./api";
import { BranchBoard } from "./branch-board";
import { ORDER_CHANNELS } from "./labels";
import { OrderHistory } from "./order-history";
import { useOnlineOrdersEnabled } from "./settings";

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

export const warehouseLabel = (row: Row) =>
  row.branch && String(row.branch) !== String(row.name)
    ? `${row.name} · ${row.branch}`
    : String(row.name);

type TabId = "entry" | "board" | "history";

export function OnlineOrdersPage() {
  const hydrated = useHydrated();
  const { l } = useLanguage();
  const { can, warehouseNames } = usePermissions();
  const onlineOrdersOn = useOnlineOrdersEnabled();
  const warehouses = useCollection("warehouses").rows;
  const canCreate = can("onlineOrders.create");
  const canFulfill = can("onlineOrders.fulfill");
  const canView = can("onlineOrders.view");
  const allowedWarehouses = warehouses.filter((row) =>
    inScope(warehouseNames, row.name),
  );
  const lockedWarehouseId =
    warehouseNames !== null && allowedWarehouses.length === 1
      ? String(allowedWarehouses[0].id)
      : "";
  const tabs = useMemo(() => {
    const list: { id: TabId; label: Label }[] = [];
    if (canCreate)
      list.push({ id: "entry", label: ["New Order", "កម្មង់ថ្មី"] });
    if (canFulfill)
      list.push({ id: "board", label: ["Branch Board", "ផ្ទាំងរង់ចាំសាខា"] });
    list.push({ id: "history", label: ["Order History", "ប្រវត្តិកម្មង់"] });
    return list;
  }, [canCreate, canFulfill]);
  const [pickedTab, setPickedTab] = useState<TabId>(() =>
    canFulfill ? "board" : canCreate ? "entry" : "history",
  );

  if (!hydrated) return null;
  if (!onlineOrdersOn)
    return (
      <section className="box no-access" role="alert">
        <Icon name="lock" size={28} />
        <h2>{l(["Online Orders is turned off", "ការកម្មង់ Online ត្រូវបានបិទ"])}</h2>
        <p>
          {l([
            "It can be turned on again in Settings → System Settings → Sales → Online Orders.",
            "អាចបើកវាឡើងវិញនៅ ការកំណត់ → ការកំណត់ប្រព័ន្ធ → ការលក់ → ការកម្មង់ Online។",
          ])}
        </p>
        <Link href="/" className="btn btn-primary">
          {l(["Back to dashboard", "ត្រឡប់ទៅផ្ទាំងគ្រប់គ្រង"])}
        </Link>
      </section>
    );
  if (!canCreate && !canFulfill && !canView)
    return (
      <section className="box no-access" role="alert">
        <Icon name="lock" size={28} />
        <h2>{l(["No permission", "គ្មានសិទ្ធិ"])}</h2>
        <p>
          {l([
            "Your user group cannot use Online Orders.",
            "ក្រុមអ្នកប្រើរបស់អ្នក មិនអាចប្រើការកម្មង់ Online បានទេ។",
          ])}
        </p>
        <Link href="/" className="btn btn-primary">
          {l(["Back to dashboard", "ត្រឡប់ទៅផ្ទាំងគ្រប់គ្រង"])}
        </Link>
      </section>
    );

  const activeTab = tabs.some((tab) => tab.id === pickedTab)
    ? pickedTab
    : tabs[0].id;

  return (
    <Box
      icon="receipt"
      title={l(["Online Orders", "ការកម្មង់ Online"])}
      intro={l([
        "Take customer orders for a branch, print the order slip at that branch, then confirm payment into a real sale.",
        "ទទួលការកម្មង់ពីភ្ញៀវសម្រាប់សាខា បោះពុម្ពសន្លឹកកម្មង់នៅសាខា រួចបញ្ជាក់ការទូទាត់ជាការលក់ពិត។",
      ])}
    >
      {tabs.length > 1 && (
        <div className="tabs order-tabs" role="tablist">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={activeTab === tab.id ? "active" : ""}
              onClick={() => setPickedTab(tab.id)}
            >
              {l(tab.label)}
            </button>
          ))}
        </div>
      )}
      <div className="order-tab-panel">
        {activeTab === "entry" && canCreate && (
          <NewOrderTab
            warehouses={allowedWarehouses}
            lockedWarehouseId={lockedWarehouseId}
          />
        )}
        {activeTab === "board" && canFulfill && (
          <BranchBoard
            warehouses={allowedWarehouses}
            lockedWarehouseId={lockedWarehouseId}
            canTakePayment={can("sales.pos")}
          />
        )}
        {activeTab === "history" && <OrderHistory warehouses={allowedWarehouses} />}
      </div>
    </Box>
  );
}

type CartLine = {
  productId: string;
  code: string;
  name: string;
  unit: string;
  quantity: number;
  /** Raw Qty text so fractions like "0." or ".5" stay while typing. */
  qtyText: string;
  price: number;
  note: string;
};

const KHMER_DIGITS = "០១២៣៤៥៦៧៨៩";

/** Keeps only digits and one decimal point; comma and Khmer digits count too. */
const cleanQuantityText = (text: string) => {
  let out = "";
  let dot = false;
  for (const raw of text) {
    const index = KHMER_DIGITS.indexOf(raw);
    const ch = index >= 0 ? String(index) : raw;
    if (ch >= "0" && ch <= "9") out += ch;
    else if ((ch === "." || ch === ",") && !dot) {
      out += ".";
      dot = true;
    }
  }
  return out;
};

const parseQuantity = (text: string) => {
  const value = Number(text);
  return Number.isFinite(value) ? value : 0;
};

function NewOrderTab({
  warehouses,
  lockedWarehouseId,
}: {
  warehouses: Row[];
  lockedWarehouseId: string;
}) {
  const { l, t } = useLanguage();
  const { products } = useProducts();
  const branches = useCollection("branches").rows;
  const areaCatalogs = useCollection("areaCatalogs").rows;
  const customers = useCollection("customers").rows;
  const [warehouseId, setWarehouseId] = useState(lockedWarehouseId);
  const [query, setQuery] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [channel, setChannel] = useState<OrderChannel>("online");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [houseNo, setHouseNo] = useState("");
  const [streetNo, setStreetNo] = useState("");
  const [note, setNote] = useState("");
  const [orderTax, setOrderTax] = useState(0);
  const [discount, setDiscount] = useState(0);
  const [shipping, setShipping] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [created, setCreated] = useState<OnlineOrder | null>(null);
  const [error, setError] = useState("");

  const effectiveWarehouseId = lockedWarehouseId || warehouseId;
  const warehouseRow = warehouses.find(
    (row) => String(row.id) === effectiveWarehouseId,
  );
  const priceGroup = effectivePriceGroup(warehouseRow, branches, areaCatalogs);
  const shopArea = areaForWarehouse(warehouseRow, branches);
  const areaId = shopArea ? String(shopArea.id) : undefined;

  const unitPrice = (product: Product) => {
    const base =
      (product.prices ?? []).find((row) => row.group === priceGroup)?.price ||
      product.price;
    return Math.round(
      activePrice({ ...product, price: base }, undefined, priceGroup, areaId),
    );
  };

  let visibleProducts: Product[] = [];
  if (warehouseRow) {
    const allowed = allowedProductIdsForWarehouse(
      warehouseRow,
      branches,
      areaCatalogs,
    );
    const list = allowed
      ? products.filter((product) => allowed.includes(String(product.id)))
      : products;
    visibleProducts = [...list].sort((a, b) => a.name.localeCompare(b.name));
  }

  const term = query.trim().toLowerCase();
  const filteredProducts = term
    ? visibleProducts.filter((product) =>
        [product.name, product.sku, product.pluCode]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(term)),
      )
    : visibleProducts;
  const matches = filteredProducts.slice(0, 12);

  const addProduct = (product: Product) => {
    if (!warehouseRow) {
      notify(
        l(["Choose the branch first", "សូមជ្រើសសាខាជាមុនសិន"]),
        "error",
      );
      return;
    }
    const price = unitPrice(product);
    setLines((old) =>
      old.some((line) => line.productId === String(product.id))
        ? old.map((line) => {
            if (line.productId !== String(product.id)) return line;
            const quantity =
              Math.round((line.quantity + 1) * 1000) / 1000;
            return { ...line, quantity, qtyText: String(quantity) };
          })
        : [
            ...old,
            {
              productId: String(product.id),
              code: product.sku || "",
              name: product.name,
              unit: productUnit(product),
              quantity: 1,
              qtyText: "1",
              price,
              note: "",
            },
          ],
    );
    setQuery("");
    setError("");
  };

  const setQuantityText = (productId: string, text: string) => {
    const next = cleanQuantityText(text);
    setLines((old) =>
      old.map((line) =>
        line.productId === productId
          ? { ...line, qtyText: next, quantity: parseQuantity(next) }
          : line,
      ),
    );
  };

  const normalizeQuantity = (productId: string) =>
    setLines((old) =>
      old.map((line) => {
        if (line.productId !== productId) return line;
        if (line.qtyText === "") return line;
        const quantity = parseQuantity(line.qtyText);
        return {
          ...line,
          quantity,
          qtyText: quantity > 0 ? String(quantity) : "0",
        };
      }),
    );

  const setLineNote = (productId: string, note: string) =>
    setLines((old) =>
      old.map((line) =>
        line.productId === productId ? { ...line, note } : line,
      ),
    );

  const removeLine = (productId: string) =>
    setLines((old) => old.filter((line) => line.productId !== productId));

  const subtotal = Math.round(
    lines.reduce((sum, line) => sum + toNumber(line.quantity) * line.price, 0),
  );
  const payable = Math.max(
    0,
    subtotal + Math.round(orderTax) - Math.round(discount) + Math.round(shipping),
  );
  const customerOptions = [
    { value: "", label: l(["Walk-in / New customer", "ទំនិញថ្មី / អតិថិជនថ្មី"]) },
    ...customers.map((row) => ({
      value: String(row.id),
      label: [row.name, row.phone].filter(Boolean).join(" · "),
    })),
  ];

  const pickCustomer = (id: string) => {
    setCustomerId(id);
    const row = customers.find((item) => String(item.id) === id);
    if (!row) return;
    setCustomerName(String(row.name ?? ""));
    setCustomerPhone(String(row.phone ?? ""));
    if (!deliveryAddress && row.address)
      setDeliveryAddress(String(row.address));
  };

  const submit = async () => {
    if (submittingRef.current) return;
    setError("");
    if (!warehouseRow) {
      setError(l(["Choose the branch first", "សូមជ្រើសសាខាជាមុនសិន"]));
      return;
    }
    if (!lines.length) {
      setError(
        l([
          "Add at least one product to the order.",
          "សូមបញ្ចូលទំនិញយ៉ាងតិចមួយក្នុងការកម្មង់។",
        ]),
      );
      return;
    }
    const invalid = lines.find(
      (line) => !Number.isFinite(toNumber(line.quantity)) || line.quantity <= 0,
    );
    if (invalid) {
      setError(
        l([
          `Quantity for ${invalid.name} must be greater than zero.`,
          `ចំនួនសម្រាប់ ${invalid.name} ត្រូវតែធំជាងសូន្យ។`,
        ]),
      );
      return;
    }
    const body: CreateOrderBody = {
      warehouseId: String(warehouseRow.id),
      customerId: customerId || undefined,
      customerName: customerName.trim() || undefined,
      customerPhone: customerPhone.trim() || undefined,
      channel,
      deliveryAddress: deliveryAddress.trim() || undefined,
      houseNo: houseNo.trim() || undefined,
      streetNo: streetNo.trim() || undefined,
      note: note.trim() || undefined,
      items: lines.map((line) => ({
        productId: line.productId,
        quantity: line.quantity,
        price: line.price,
        note: line.note.trim() || undefined,
      })),
      orderTax: Math.max(0, Math.round(toNumber(orderTax))),
      discount: Math.max(0, Math.round(toNumber(discount))),
      shipping: Math.max(0, Math.round(toNumber(shipping))),
    };
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const order = await createOnlineOrder(body);
      setCreated(order);
      setLines([]);
      setCustomerId("");
      setCustomerName("");
      setCustomerPhone("");
      setChannel("online");
      setDeliveryAddress("");
      setHouseNo("");
      setStreetNo("");
      setNote("");
      setOrderTax(0);
      setDiscount(0);
      setShipping(0);
      setQuery("");
      notify(
        l([
          `Order ${order.reference} sent to ${order.warehouse || warehouseRow.name}.`,
          `ការកម្មង់ ${order.reference} បានផ្ញើទៅ ${order.warehouse || warehouseRow.name}។`,
        ]),
      );
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      notify(message, "error");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="order-entry">
      <div className="order-card">
        <h3 className="order-card-title">
          {l(["Order details", "ព័ត៌មានការកម្មង់"])}
        </h3>
        <div className="form-grid cols-3">
          <Field
            label={l(["Send to branch", "ផ្ញើទៅសាខា"])}
            required
            hint={
              lockedWarehouseId
                ? l(["Fixed to your branch", "កំណត់តាមសាខារបស់អ្នក"])
                : l([
                    "Choose the nearest branch to the customer.",
                    "ជ្រើសសាខាជិតបំផុតនឹងអតិថិជន។",
                  ])
            }
          >
            <Select
              ariaLabel={l(["Send to branch", "ផ្ញើទៅសាខា"])}
              value={effectiveWarehouseId}
              disabled={!!lockedWarehouseId}
              placeholder={l(["Choose branch…", "ជ្រើសសាខា…"])}
              options={warehouses.map((row) => ({
                value: String(row.id),
                label: warehouseLabel(row),
              }))}
              onChange={(value) => {
                setWarehouseId(value);
                setLines([]);
                setQuery("");
                setError("");
              }}
            />
          </Field>
          <Field label={l(["Existing customer", "អតិថិជនមានស្រាប់"])}>
            <Select
              ariaLabel={l(["Existing customer", "អតិថិជនមានស្រាប់"])}
              searchPlaceholder={`${t.searchLabel}…`}
              value={customerId}
              options={customerOptions}
              onChange={pickCustomer}
            />
          </Field>
          <Field label={l(["Customer name", "ឈ្មោះអតិថិជន"])}>
            <input
              className="form-control"
              type="text"
              maxLength={120}
              value={customerName}
              onChange={(event) => setCustomerName(event.target.value)}
            />
          </Field>
          <Field label={l(["Phone", "ទូរស័ព្ទ"])}>
            <input
              className="form-control"
              type="tel"
              maxLength={40}
              value={customerPhone}
              onChange={(event) => setCustomerPhone(event.target.value)}
            />
          </Field>
          <Field label={l(["Order / Shop", "Order / ហាង"])}>
            <Select
              ariaLabel={l(["Order / Shop", "Order / ហាង"])}
              noSearch
              value={channel}
              options={ORDER_CHANNELS.map((row) => ({
                value: row.value,
                label: l(row.label),
              }))}
              onChange={(value) =>
                setChannel(
                  ORDER_CHANNELS.some((row) => row.value === value)
                    ? (value as OrderChannel)
                    : "online",
                )
              }
            />
          </Field>
          <Field label={l(["Location", "ទីតាំង"])}>
            <input
              className="form-control"
              type="text"
              maxLength={255}
              value={deliveryAddress}
              onChange={(event) => setDeliveryAddress(event.target.value)}
            />
          </Field>
          <Field label={l(["House No.", "លេខផ្ទះ"])}>
            <input
              className="form-control"
              type="text"
              maxLength={60}
              value={houseNo}
              onChange={(event) => setHouseNo(event.target.value)}
            />
          </Field>
          <Field label={l(["Street No.", "លេខផ្លូវ"])}>
            <input
              className="form-control"
              type="text"
              maxLength={60}
              value={streetNo}
              onChange={(event) => setStreetNo(event.target.value)}
            />
          </Field>
          <Field label={l(["Note", "កំណត់ចំណាំ"])}>
            <input
              className="form-control"
              type="text"
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </Field>
        </div>
      </div>

      <div className="order-card">
        <h3 className="order-card-title">
          {l(["Products", "ទំនិញ"])}
        </h3>
        {!warehouseRow ? (
          <p className="help-note">
            {l([
              "Choose the branch first to see the products it sells.",
              "សូមជ្រើសសាខាជាមុនសិន ដើម្បីមើលទំនិញដែលសាខានោះលក់។",
            ])}
          </p>
        ) : (
          <>
            <div className="order-product-search">
              <div className="order-product-search-box">
                <Icon name="search" size={15} />
                <input
                  className="form-control"
                  type="search"
                  aria-label={l(["Search product", "ស្វែងរកទំនិញ"])}
                  placeholder={l([
                    "Search product by name or code…",
                    "ស្វែងរកទំនិញតាមឈ្មោះ ឬកូដ…",
                  ])}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      if (matches[0]) addProduct(matches[0]);
                    } else if (event.key === "Escape") {
                      setQuery("");
                    }
                  }}
                />
                {query && (
                  <button
                    type="button"
                    className="order-product-search-clear"
                    aria-label={l(["Clear search", "សម្អាតការស្វែងរក"])}
                    title={l(["Clear search", "សម្អាតការស្វែងរក"])}
                    onClick={() => setQuery("")}
                  >
                    ×
                  </button>
                )}
              </div>
              {!!visibleProducts.length && (
                <small className="order-product-search-meta">
                  {term
                    ? l([
                        `${filteredProducts.length} of ${visibleProducts.length} products match`,
                        `ត្រូវនឹងទំនិញ ${filteredProducts.length} ក្នុងចំណោម ${visibleProducts.length}`,
                      ])
                    : l([
                        `${visibleProducts.length} products available`,
                        `មានទំនិញ ${visibleProducts.length} មុខ`,
                      ])}
                  {matches.length < filteredProducts.length &&
                    ` · ${l([`showing first ${matches.length}`, `បង្ហាញ ${matches.length} ដំបូង`])}`}
                </small>
              )}
            </div>
            {!visibleProducts.length ? (
              <p className="help-note">
                {l([
                  "No products are available for this branch.",
                  "មិនមានទំនិញសម្រាប់សាខានេះទេ។",
                ])}
              </p>
            ) : (
              <div className="order-product-results">
                {matches.map((product) => (
                  <button
                    type="button"
                    key={String(product.id)}
                    className="order-product-option"
                    onClick={() => addProduct(product)}
                  >
                    <span className="order-product-main">
                      <b>{product.name}</b>
                      <small>
                        {[product.sku, productUnit(product)]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </span>
                    <span className="order-product-side">
                      <b>{formatMoney(unitPrice(product))}</b>
                      <small>
                        + {l(["Add", "បន្ថែម"])}
                      </small>
                    </span>
                  </button>
                ))}
                {!matches.length && (
                  <p className="help-note">
                    {l(["No matching products.", "រកមិនឃើញទំនិញទេ។"])}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>

      <div className="order-card">
        <h3 className="order-card-title">
          {l(["Order items", "ទំនិញក្នុងការកម្មង់"])}{" "}
          {lines.length > 0 && <span className="order-count">{lines.length}</span>}
        </h3>
        {!lines.length ? (
          <p className="help-note">
            {l([
              "No products added yet.",
              "មិនទាន់មានទំនិញនៅឡើយទេ។",
            ])}
          </p>
        ) : (
          <div className="table-responsive">
            <table className="data-table compact order-lines">
              <thead>
                <tr>
                  <th>{l(["Product", "ទំនិញ"])}</th>
                  <th>{l(["Options", "ជម្រើស"])}</th>
                  <th>{l(["Qty", "ចំនួន"])}</th>
                  <th>{l(["Unit price", "តម្លៃរាយ"])}</th>
                  <th>{l(["Total", "សរុប"])}</th>
                  <th className="icon-col" />
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.productId}>
                    <td className="align-left">
                      <b>{line.name}</b>
                      {line.code && <small className="order-line-code"> {line.code}</small>}
                    </td>
                    <td className="align-left order-line-options">
                      <input
                        className="form-control"
                        type="text"
                        maxLength={255}
                        aria-label={l(["Options", "ជម្រើស"])}
                        placeholder={l([
                          "Slice / no sugar…",
                          "ហាន់ / មិនយកស្ករ…",
                        ])}
                        value={line.note}
                        onChange={(event) =>
                          setLineNote(line.productId, event.target.value)
                        }
                      />
                    </td>
                    <td className="qty-col">
                      <div className="cell-input order-qty-input">
                        <input
                          className="form-control"
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          aria-label={l(["Quantity", "ចំនួន"])}
                          value={line.qtyText}
                          onChange={(event) =>
                            setQuantityText(line.productId, event.target.value)
                          }
                          onBlur={() => normalizeQuantity(line.productId)}
                        />
                        <small>{line.unit}</small>
                      </div>
                    </td>
                    <td className="align-right">{formatMoney(line.price)}</td>
                    <td className="align-right">
                      {formatMoney(toNumber(line.quantity) * line.price)}
                    </td>
                    <td className="icon-col">
                      <button
                        type="button"
                        className="link-danger"
                        aria-label={t.remove}
                        title={t.remove}
                        onClick={() => removeLine(line.productId)}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="form-grid cols-3 order-adjustments">
          <Field label={l(["Order tax (៛)", "ពន្ធបញ្ជាទិញ (៛)"])}>
            <NumberInput
              className="form-control"
              min="0"
              step="100"
              value={orderTax}
              onChange={setOrderTax}
            />
          </Field>
          <Field label={l(["Discount (៛)", "បញ្ចុះតម្លៃ (៛)"])}>
            <NumberInput
              className="form-control"
              min="0"
              step="100"
              value={discount}
              onChange={setDiscount}
            />
          </Field>
          <Field label={l(["Shipping (៛)", "ដឹកជញ្ជូន (៛)"])}>
            <NumberInput
              className="form-control"
              min="0"
              step="100"
              value={shipping}
              onChange={setShipping}
            />
          </Field>
        </div>
        <div className="order-totals">
          <div>
            <span>{t.subtotal}</span>
            <b>{formatMoney(subtotal)}</b>
          </div>
          {!!Math.round(discount) && (
            <div>
              <span>{l(["Discount", "បញ្ចុះតម្លៃ"])}</span>
              <b>-{formatMoney(Math.round(discount))}</b>
            </div>
          )}
          {!!Math.round(orderTax) && (
            <div>
              <span>{t.orderTax}</span>
              <b>{formatMoney(Math.round(orderTax))}</b>
            </div>
          )}
          {!!Math.round(shipping) && (
            <div>
              <span>{t.shipping}</span>
              <b>{formatMoney(Math.round(shipping))}</b>
            </div>
          )}
          <div className="order-grand">
            <span>{t.grandTotal}</span>
            <b>{formatMoney(payable)}</b>
          </div>
        </div>
        <p className="help-note">
          {l([
            "The final price is calculated by the server from the branch's price list and promotions. Stock is checked now and deducted only when the branch confirms payment.",
            "តម្លៃចុងក្រោយគណនាដោយម៉ាស៊ីនមេតាមតារាងតម្លៃ និងប្រូម៉ូសិនរបស់សាខា។ ស្តុកត្រូវបានពិនិត្យឥឡូវ ហើយកាត់តែពេលសាខាបញ្ជាក់ការទូទាត់។",
          ])}
        </p>
        {error && (
          <p className="order-error" role="alert">
            {error}
          </p>
        )}
        <div className="button-row order-submit-row">
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={submitting}
            onClick={() => void submit()}
          >
            <Icon name="receipt" size={16} />{" "}
            {submitting
              ? l(["Sending…", "កំពុងផ្ញើ…"])
              : l(["Send order to branch", "ផ្ញើការកម្មង់ទៅសាខា"])}
          </button>
        </div>
      </div>

      {created && (
        <Modal
          open
          size="md"
          title={l(["Order sent", "បានផ្ញើការកម្មង់"])}
          onClose={() => setCreated(null)}
          footer={
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setCreated(null)}
            >
              {t.close}
            </button>
          }
        >
          <div className="order-created">
            <p>
              <span>{t.referenceNo}</span>
              <b>{created.reference}</b>
            </p>
            <p>
              <span>{l(["Branch", "សាខា"])}</span>
              <b>
                {[created.warehouse, created.branch]
                  .filter(Boolean)
                  .join(" · ") || "—"}
              </b>
            </p>
            <p>
              <span>{l(["Items", "ទំនិញ"])}</span>
              <b>{formatNumber(created.items.length)}</b>
            </p>
            <p>
              <span>{t.grandTotal}</span>
              <b>{formatMoney(created.grandTotal)}</b>
            </p>
            <p>
              <span>{l(["Status", "ស្ថានភាព"])}</span>
              <b>{l(["Waiting at the branch", "កំពុងរង់ចាំនៅសាខា"])}</b>
            </p>
            <p>
              <span>{t.date}</span>
              <b>{formatDate(created.createdAt, true)}</b>
            </p>
            {created.warnings?.length > 0 && (
              <div className="order-warning-box">
                <b>
                  {l(["Stock warning", "ប្រកាសស្តុក"])}
                </b>
                {created.warnings.map((warning, index) => (
                  <p key={index}>• {warning}</p>
                ))}
              </div>
            )}
            <p className="help-note">
              {l([
                "The branch screen will alert and print the order slip automatically. No stock or sale was recorded yet.",
                "អេក្រង់សាខានឹងរោទិ៍ និងបោះពុម្ពសន្លឹកកម្មង់ដោយស្វ័យប្រវត្តិ។ មិនទាន់កាត់ស្តុក ឬកត់ត្រាការលក់នៅឡើយទេ។",
              ])}
            </p>
          </div>
        </Modal>
      )}
    </div>
  );
}
