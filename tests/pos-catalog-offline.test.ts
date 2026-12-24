import test from "node:test";
import assert from "node:assert/strict";

test("offline catalog filters, searches, sorts and pages locally", async () => {
  const { offlineCatalogPage } = await import(
    "../src/features/products/pos-catalog"
  );
  const products = [
    { id: "1", name: "Zebra fish", sku: "FISH-002", pluCode: "22", category: "Meat" },
    { id: "2", name: "Beef", sku: "MEAT-001", pluCode: "11", category: "Meat" },
    { id: "3", name: "Coke", sku: "DRINK-001", category: "Drinks" },
  ];

  assert.deepEqual(
    offlineCatalogPage(products as never, "", "all", 0, 10).products.map(
      (row) => row.id,
    ),
    ["2", "3", "1"],
  );
  assert.deepEqual(
    offlineCatalogPage(products as never, "fish", "all", 0, 10).products.map(
      (row) => row.id,
    ),
    ["1"],
  );
  assert.deepEqual(
    offlineCatalogPage(products as never, "11", "all", 0, 10).products.map(
      (row) => row.id,
    ),
    ["2"],
  );
  assert.deepEqual(
    offlineCatalogPage(products as never, "", "Drinks", 0, 10).products.map(
      (row) => row.id,
    ),
    ["3"],
  );
  const page = offlineCatalogPage(products as never, "", "all", 1, 2);
  assert.equal(page.total, 3);
  assert.deepEqual(
    page.products.map((row) => row.id),
    ["1"],
  );
});
