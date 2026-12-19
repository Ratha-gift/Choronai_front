import type { LineItem, Row, Transaction } from "./types";

// Neutral sample records so every screen has something to show on first
// visit. Replace with the client's data (or an API) before going live.

const DAY = 86_400_000;
// Fixed anchor (not Date.now()) so server and browser build identical
// samples; a long-running server would otherwise render other dates.
const NOW = new Date(2026, 9, 29).getTime();
const daysAgo = (days: number, hour = 9) => {
  const date = new Date(NOW - days * DAY);
  date.setHours(hour, (days * 7) % 60, 0, 0);
  return date.toISOString();
};

const PRODUCTS = [
  ["sample-1", "MEAT-001", "Fresh beef", 32000, 25000],
  ["sample-2", "MEAT-002", "Fresh pork", 26000, 20000],
  ["sample-3", "FISH-001", "Striped catfish", 14000, 10000],
  ["sample-4", "FISH-002", "Snakehead fish", 28000, 21000],
  ["sample-5", "MEAT-003", "Whole chicken", 18000, 14000],
] as const;

const item = (index: number, quantity: number, cost = false): LineItem => {
  const [productId, code, name, price, unitCost] = PRODUCTS[index];
  return {
    productId,
    code,
    name,
    unit: "kg",
    quantity,
    price: cost ? unitCost : price,
  };
};

const transaction = (
  id: string,
  date: string,
  reference: string,
  items: LineItem[],
  extra: Partial<Transaction> = {},
): Transaction => {
  const total = items.reduce(
    (sum, line) => sum + line.price * line.quantity,
    0,
  );
  const grandTotal = total + (extra.shipping ?? 0) - (extra.discount ?? 0);
  const paid = extra.paid ?? grandTotal;
  return {
    id,
    date,
    reference,
    branch: "Central",
    warehouse: "Main warehouse",
    items,
    total,
    orderTax: 0,
    discount: 0,
    shipping: 0,
    grandTotal,
    paid,
    returned: 0,
    balance: grandTotal - paid,
    paymentStatus: paid >= grandTotal ? "paid" : paid > 0 ? "partial" : "due",
    status: "completed",
    createdBy: "admin021",
    ...extra,
  };
};

export const SEED_SALES: Transaction[] = Array.from({ length: 18 }, (_, i) =>
  transaction(
    `sale-${i + 1}`,
    daysAgo(i * 5 + 1, 9 + (i % 8)),
    `SALE/2026/${String(i + 1).padStart(4, "0")}`,
    [item(i % 5, 1 + (i % 3)), item((i + 2) % 5, 0.5 + (i % 2))],
    {
      customer: i % 4 === 0 ? "Sok Dara" : "Walk-in Customer",
      ...(i === 3 ? { paid: 20000 } : {}),
    },
  ),
);

/** Goods that came in, with expiry dates (feeds the expiry reports). */
export const SEED_STOCK_RECEIVES: Transaction[] = Array.from(
  { length: 6 },
  (_, i) =>
    transaction(
      `stock-receive-${i + 1}`,
      daysAgo(i * 14 + 3, 8),
      `SRC/2026/${String(i + 1).padStart(4, "0")}`,
      [
        { ...item(i % 5, 20, true), expiry: daysAgo(-10 - i * 9).slice(0, 10) },
        { ...item((i + 1) % 5, 15, true), expiry: daysAgo(-40).slice(0, 10) },
      ],
      { status: "completed" },
    ),
);

export const SEED_SALE_RETURNS: Transaction[] = [
  transaction("return-1", daysAgo(4, 15), "SR/2026/0001", [item(0, 0.5)], {
    referenceTo: "SALE/2026/0001",
    customer: "Walk-in Customer",
  }),
];

export const SEED_ADJUSTMENTS: Transaction[] = [
  transaction(
    "adjustment-1",
    daysAgo(2, 17),
    "QA/2026/0001",
    [{ ...item(2, 2, true), type: "subtraction" }],
    { note: "Damaged on delivery", status: "approved" },
  ),
  transaction(
    "adjustment-2",
    daysAgo(9, 11),
    "QA/2026/0002",
    [{ ...item(4, 3, true), type: "addition" }],
    { note: "Stock count correction", status: "approved" },
  ),
];

const rows = <T extends Record<string, unknown>>(prefix: string, items: T[]) =>
  items.map((row, i) => ({ id: `${prefix}-${i + 1}`, ...row })) as (Row & T)[];

export const SEED = {
  customers: rows("customer", [
    {
      company: "",
      name: "Walk-in Customer",
      phone: "-",
      email: "",
      customerGroup: "General",
      priceGroup: "Default",
      address: "",
      code: "CUS0001",
      awardPoints: 0,
    },
    {
      company: "",
      name: "Sok Dara",
      phone: "012 000 111",
      email: "",
      customerGroup: "Retail",
      priceGroup: "Default",
      address: "Phnom Penh",
      code: "CUS0002",
      awardPoints: 120,
    },
    {
      company: "Riverside Restaurant",
      name: "Chan Sophea",
      phone: "012 000 222",
      email: "orders@example.com",
      customerGroup: "Wholesale",
      priceGroup: "Wholesale",
      address: "Phnom Penh",
      code: "CUS0003",
      awardPoints: 860,
    },
    {
      company: "",
      name: "Mony Vannak",
      phone: "012 000 401",
      email: "",
      customerGroup: "VIP",
      priceGroup: "Default",
      address: "Phnom Penh",
      code: "CUS0004",
      awardPoints: 1250,
    },
    {
      company: "",
      name: "Sreyneang Kim",
      phone: "012 000 402",
      email: "",
      customerGroup: "VIP",
      priceGroup: "Default",
      address: "Phnom Penh",
      code: "CUS0005",
      awardPoints: 980,
    },
    {
      company: "Golden Lotus Cafe",
      name: "Dara Chea",
      phone: "012 000 403",
      email: "",
      customerGroup: "VIP",
      priceGroup: "Wholesale",
      address: "Phnom Penh",
      code: "CUS0006",
      awardPoints: 2100,
    },
    {
      company: "",
      name: "Sokha Lim",
      phone: "012 000 404",
      email: "",
      customerGroup: "VIP",
      priceGroup: "Default",
      address: "Phnom Penh",
      code: "CUS0007",
      awardPoints: 760,
    },
    {
      company: "",
      name: "Pisey Heng",
      phone: "012 000 405",
      email: "",
      customerGroup: "VIP",
      priceGroup: "Default",
      address: "Phnom Penh",
      code: "CUS0008",
      awardPoints: 1540,
    },
  ]),
  suppliers: rows("supplier", [
    {
      company: "General",
      name: "General",
      phone: "-",
      email: "",
      city: "",
      country: "Cambodia",
    },
    {
      company: "Mekong Fresh Supply",
      name: "Vannak",
      phone: "012 000 333",
      email: "sales@example.com",
      city: "Phnom Penh",
      country: "Cambodia",
    },
  ]),
  users: rows("user", [
    {
      firstName: "Admin",
      lastName: "Choronai",
      username: "admin021",
      email: "admin@example.com",
      group: "Owner",
      branch: "Central",
      status: "active",
      // Starting password "admin123" (see src/lib/auth.ts). Change it under
      // People → Users.
      passwordHash:
        "8924315e6e7817781fae6a97075fafdeeb16b96b53b4aacf38836d35855bdfc9",
    },
    {
      firstName: "Manager",
      lastName: "One",
      username: "manager01",
      email: "manager@example.com",
      group: "Admin",
      branch: "Central",
      status: "active",
      // Starting password "manager123".
      passwordHash:
        "982759dbb89bc9397301aaddde568caf12ee03a2f1b5fe15c49fe4f1cf361dd2",
    },
    {
      firstName: "Cashier",
      lastName: "One",
      username: "cashier01",
      email: "cashier@example.com",
      group: "Sale",
      branch: "Central",
      status: "active",
      // Starting password "cashier123".
      passwordHash:
        "3558ccc6e6d59e087d653a4031d3c77b54a165e36f11531143541ac820fb2ee7",
    },
  ]),
  branches: rows("branch", [
    {
      nameKm: "សាខាកណ្ដាល",
      name: "Central",
      warehouse: "Main warehouse",
      vat: "",
      phone: "012 000 444",
      email: "central@example.com",
      city: "Phnom Penh",
      country: "Cambodia",
    },
  ]),
  warehouses: rows("warehouse", [
    {
      code: "MAIN",
      name: "Main warehouse",
      priceGroup: "Default",
      phone: "",
      email: "",
      address: "Phnom Penh",
    },
    {
      code: "COLD",
      name: "Cold room",
      priceGroup: "Default",
      phone: "",
      email: "",
      address: "Phnom Penh",
    },
  ]),
  categories: rows("category", [
    { code: "Meat", name: "Meat / សាច់", parent: "" },
    { code: "Fish", name: "Fish / ត្រី", parent: "" },
    { code: "Other", name: "Other / ផ្សេងៗ", parent: "" },
  ]),
  units: rows("unit", [
    { code: "kg", name: "Kilogram", baseUnit: "", operator: "", value: "" },
    { code: "g", name: "Gram", baseUnit: "kg", operator: "/", value: "1000" },
    { code: "pcs", name: "Piece", baseUnit: "", operator: "", value: "" },
    { code: "box", name: "Box", baseUnit: "", operator: "", value: "" },
  ]),
  brands: rows("brand", [] as Record<string, unknown>[]),
  customerGroups: rows("customer-group", [
    { name: "General", percentage: 0 },
    { name: "Retail", percentage: 0 },
    { name: "Wholesale", percentage: -5 },
    { name: "VIP", percentage: 0 },
  ]),
  priceGroups: rows("price-group", [
    { name: "Default" },
    { name: "Wholesale" },
  ]),
  areaCatalogs: rows("area-catalog", [] as Record<string, unknown>[]),
  paymentTerms: rows("payment-term", [
    {
      description: "Cash Only",
      dueDays: 0,
      dueDayDiscount: 0,
      discount: "0 Percentage",
    },
    {
      description: "7 Days",
      dueDays: 7,
      dueDayDiscount: 0,
      discount: "0 Percentage",
    },
    {
      description: "30 Days",
      dueDays: 30,
      dueDayDiscount: 0,
      discount: "0 Percentage",
    },
  ]),
  currencies: rows("currency", [
    { code: "KHR", name: "Riel", rate: 1 },
    { code: "USD", name: "US Dollar", rate: 4100 },
  ]),
  taxRates: rows("tax-rate", [
    { name: "No Tax", code: "NT", rate: 0, type: "Fixed" },
    { name: "VAT @10%", code: "VAT10", rate: 10, type: "Percentage" },
  ]),
  userGroups: rows("user-group", [
    { name: "owner", description: "Owner" },
    { name: "admin", description: "Admin" },
    { name: "sale", description: "Sale" },
  ]),
  printers: rows("printer", [
    {
      title: "Receipt printer",
      type: "network",
      profile: "simple",
      path: "",
      ip: "192.168.1.88",
      port: "9100",
    },
  ]),
  productRewards: rows("product-reward", [
    { code: "RW001", name: "Free 1 kg pork", type: "standard", points: 300 },
    {
      code: "RW002",
      name: "Free whole chicken",
      type: "standard",
      points: 180,
    },
  ]),
  memberCards: rows("member-card", [
    {
      cardNo: "00001",
      awardPoints: 860,
      spent: 2150000,
      createdBy: "admin021",
      customer: "012 000 222",
      expiry: daysAgo(-300).slice(0, 10),
    },
    {
      cardNo: "00002",
      awardPoints: 120,
      spent: 310000,
      createdBy: "admin021",
      customer: "012 000 111",
      expiry: daysAgo(-120).slice(0, 10),
    },
    {
      cardNo: "00003",
      awardPoints: 1250,
      spent: 3125000,
      createdBy: "admin021",
      customer: "012 000 401",
      expiry: daysAgo(-300).slice(0, 10),
    },
    {
      cardNo: "00004",
      awardPoints: 980,
      spent: 2450000,
      createdBy: "admin021",
      customer: "012 000 402",
      expiry: daysAgo(-280).slice(0, 10),
    },
    {
      cardNo: "00005",
      awardPoints: 2100,
      spent: 5250000,
      createdBy: "admin021",
      customer: "012 000 403",
      expiry: daysAgo(-260).slice(0, 10),
    },
  ]),
  sales: SEED_SALES as Row[],
  saleReturns: SEED_SALE_RETURNS as Row[],
  stockReceives: SEED_STOCK_RECEIVES as Row[],
  stockIssues: [] as Row[],
  adjustments: SEED_ADJUSTMENTS as Row[],
  suspendedSales: [] as Row[],
  registers: [] as Row[],
  rewardLedger: [] as Row[],
};
