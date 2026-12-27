import test from "node:test";
import assert from "node:assert/strict";
import {
  activePrice,
  legacyPromotionProjection,
  normalizePromotions,
  productPromotions,
  promotionActive,
  promotionPriceFor,
} from "../src/features/products/promotion";
import { toProduct } from "../src/features/products/pos-catalog";
import type { Product, Promotion } from "../src/features/products/types";

const base = (overrides: Partial<Product> = {}): Product => ({
  id: "p1",
  name: "Test",
  sku: "T1",
  category: "Other",
  price: 10000,
  quantity: 0,
  unit: "pcs",
  image: "",
  updatedAt: null,
  ...overrides,
});

const promo = (overrides: Partial<Promotion> = {}): Promotion => ({
  price: 8000,
  start: "2026-12-01",
  end: "2026-12-31",
  group: null,
  branchId: null,
  ...overrides,
});

test("a product's promotion list wins over the old single promotion", () => {
  const legacy = base({
    promotion: promo({ price: 7000 }),
    promotions: [promo({ price: 9000 })],
  });
  assert.deepEqual(
    productPromotions(legacy).map((row) => row.price),
    [9000],
  );

  // An explicit empty list means "no promotions", even with old data around.
  assert.deepEqual(
    productPromotions(base({ promotion: promo(), promotions: [] })),
    [],
  );
  // Old products with no list still read the single legacy promotion.
  assert.equal(productPromotions(base({ promotion: promo({ price: 6000 }) }))[0].price, 6000);
});

test("normalizePromotions keeps valid entries and accepts snake_case Area ids", () => {
  const rows = normalizePromotions([
    { price: 5000, start: "2026-12-01T00:00:00Z", end: "2026-12-31", branch_id: "area-1", group: "" },
    { price: 0, branchId: null },
    { price: 4000, branchId: "area-2", group: " Wholesale " },
    null,
  ]);
  assert.deepEqual(rows, [
    { price: 5000, start: "2026-12-01", end: "2026-12-31", group: null, branchId: "area-1" },
    { price: 4000, start: null, end: null, group: "Wholesale", branchId: "area-2" },
  ]);
});

test("prices pick Area over Price Group over All, with inclusive dates", () => {
  const product = base({
    promotions: [
      promo({ price: 9500 }),
      promo({ price: 9000, group: "Wholesale" }),
      promo({ price: 8500, branchId: "area-1" }),
      promo({ price: 5000, branchId: "area-2" }),
    ],
  });
  assert.equal(promotionPriceFor(product, "2026-12-10", "Wholesale", "area-1"), 8500);
  assert.equal(promotionPriceFor(product, "2026-12-10", "Wholesale", "area-2"), 5000);
  assert.equal(promotionPriceFor(product, "2026-12-10", "Wholesale", "area-3"), 9000);
  assert.equal(promotionPriceFor(product, "2026-12-10", "Retail", "area-3"), 9500);
  assert.equal(promotionPriceFor(product, "2026-12-10", "Retail"), 9500);
  // Start and end days are both inside the promotion window.
  assert.equal(promotionPriceFor(product, "2026-12-01", "Wholesale", "area-1"), 8500);
  assert.equal(promotionPriceFor(product, "2026-12-31", "Wholesale", "area-1"), 8500);
  assert.equal(promotionPriceFor(product, "2026-11-30", "Wholesale", "area-1"), null);
  assert.equal(promotionPriceFor(product, "2027-01-01", "Wholesale", "area-1"), null);
  assert.equal(activePrice(product, "2026-12-10", "Wholesale", "area-1"), 8500);
  assert.equal(activePrice(product, "2027-01-01", "Wholesale", "area-1"), 10000);
  assert.equal(promotionActive(product, "2026-12-10", "Wholesale", "area-1"), true);
  assert.equal(promotionActive(product, "2027-01-01", "Wholesale", "area-1"), false);
});

test("the first matching promotion wins when scopes tie", () => {
  const product = base({
    promotions: [
      promo({ price: 8000 }),
      promo({ price: 7000 }),
    ],
  });
  assert.equal(promotionPriceFor(product, "2026-12-10"), 8000);
});

test("scoped promotions only apply to their Area or price group", () => {
  const product = base({
    promotions: [
      promo({ price: 8500, branchId: "area-1" }),
      promo({ price: 9000, group: "Wholesale" }),
    ],
  });
  assert.equal(promotionPriceFor(product, "2026-12-10", "Retail", "area-2"), null);
  assert.equal(promotionPriceFor(product, "2026-12-10", "Retail"), null);
  assert.equal(promotionPriceFor(product, "2026-12-10", "Wholesale"), 9000);
  assert.equal(promotionPriceFor(product, "2026-12-10", "Retail", "area-1"), 8500);
});

test("legacy projection mirrors the old single columns", () => {
  const areaGroup = (name: string) => name.startsWith("Area · ");
  assert.deepEqual(
    legacyPromotionProjection(
      [
        promo({ price: 8500, branchId: "area-1" }),
        promo({ price: 9000, group: "Wholesale" }),
        promo({ price: 9500 }),
      ],
      areaGroup,
    ),
    promo({ price: 9500 }),
  );
  assert.deepEqual(
    legacyPromotionProjection(
      [
        promo({ price: 8500, branchId: "area-1" }),
        promo({ price: 9000, group: "Area · Kandal" }),
        promo({ price: 9200, group: "Wholesale" }),
      ],
      areaGroup,
    ),
    promo({ price: 9200, group: "Wholesale" }),
  );
  assert.equal(
    legacyPromotionProjection(
      [promo({ price: 8500, branchId: "area-1" }), promo({ price: 9000, group: "Area · Kandal" })],
      areaGroup,
    ),
    null,
  );
});

test("POS catalog rows keep scoped promotions in both camelCase and snake_case", () => {
  const camel = toProduct(
    {
      id: "p1",
      name: "Beef",
      sku: "B1",
      price: 10000,
      promotion: { price: 9000, start: "2026-12-01", end: "2026-12-31" },
      promotions: [{ price: 8000, start: "2026-12-01", end: "2026-12-31", branchId: "area-1", group: null }],
    },
    "w1",
  );
  assert.deepEqual(camel.promotions, [
    { price: 8000, start: "2026-12-01", end: "2026-12-31", group: null, branchId: "area-1" },
  ]);
  assert.equal(promotionPriceFor(camel, "2026-12-10", "", "area-1"), 8000);
  assert.equal(promotionPriceFor(camel, "2026-12-10", "", "area-2"), null);

  const snake = toProduct(
    {
      id: "p2",
      name: "Fish",
      sku: "F1",
      price: 12000,
      promotions: [{ price: 10000, start: "2026-12-01", end: "2026-12-31", group: "Wholesale" }],
    },
    "w1",
  );
  assert.equal(promotionPriceFor(snake, "2026-12-10", "Wholesale"), 10000);
  assert.equal(promotionPriceFor(snake, "2026-12-10", "Retail"), null);
});
