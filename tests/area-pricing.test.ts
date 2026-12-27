import test from "node:test";
import assert from "node:assert/strict";
import {
  allowedCategoriesForWarehouse,
  allowedProductIdsForWarehouse,
  areaForWarehouse,
  areaPriceGroupFor,
  branchUnitArea,
  catalogForWarehouse,
  effectivePriceGroup,
  isAreaPriceGroup,
  isShopWarehouse,
  shopBranchForWarehouse,
} from "../src/features/settings/branch-tree";

const tree = [
  { id: "co", name: "Co", kind: "company", parentId: null },
  { id: "unit", name: "Toub", kind: "unit", parentId: "co" },
  { id: "area", name: "Kandal", kind: "area", parentId: "unit" },
  {
    id: "shop",
    name: "Kandal Shop",
    kind: "branch",
    parentId: "area",
    warehouse: "Kandal WH",
  },
];
const catalogs = [{ id: "c1", branchId: "area", priceGroup: "Area · Kandal" }];

test("Option A pricing helpers resolve the Area group above a shop warehouse", () => {
  const warehouse = {
    id: "w1",
    name: "Kandal WH",
    branchId: "shop",
    branch: "Kandal Shop",
    priceGroup: "Wholesale",
  };

  assert.equal(shopBranchForWarehouse(warehouse, tree)?.id, "shop");
  assert.equal(isShopWarehouse(warehouse, tree), true);
  assert.equal(areaForWarehouse(warehouse, tree)?.id, "area");
  assert.equal(areaPriceGroupFor(warehouse, tree, catalogs), "Area · Kandal");
  assert.equal(effectivePriceGroup(warehouse, tree, catalogs), "Area · Kandal");
  assert.equal(isAreaPriceGroup("Area · Kandal", catalogs), true);
  assert.equal(isAreaPriceGroup("Wholesale", catalogs), false);

  // Snapshot camel/snake shapes and branch.warehouse-only links both work.
  const local = { id: "w3", name: "Kandal WH", priceGroup: "Wholesale" };
  assert.equal(effectivePriceGroup(local, tree, catalogs), "Area · Kandal");
  const snake = {
    id: "w4",
    name: "Kandal WH",
    branch_id: "shop",
    price_group: "Wholesale",
  };
  assert.equal(
    effectivePriceGroup(snake, tree, [
      { id: "c2", branch_id: "area", price_group: "Area · Kandal" },
    ]),
    "Area · Kandal",
  );
});

test("Option A pricing helpers keep the legacy group before an Area catalog is set", () => {
  const warehouse = {
    id: "w1",
    name: "Kandal WH",
    branchId: "shop",
    priceGroup: "Wholesale",
  };

  assert.equal(isShopWarehouse(warehouse, tree), true);
  assert.equal(areaPriceGroupFor(warehouse, tree, []), "");
  assert.equal(effectivePriceGroup(warehouse, tree, []), "Wholesale");
  assert.equal(isAreaPriceGroup("Wholesale", []), false);

  // Main/unlinked warehouses keep their manual price group.
  const main = { id: "w2", name: "Main warehouse", priceGroup: "Default" };
  assert.equal(isShopWarehouse(main, tree), false);
  assert.equal(areaForWarehouse(main, tree), null);
  assert.equal(effectivePriceGroup(main, tree, catalogs), "Default");
});

test("Area catalog helpers list only the products and categories allowed for a shop warehouse", () => {
  const warehouse = { id: "w1", name: "Kandal WH", branchId: "shop" };
  const withItems = [
    {
      id: "c1",
      branchId: "area",
      priceGroup: "Area · Kandal",
      categories: ["Meat", "Fish", "Meat"],
      items: [
        { productId: "beef", price: 33000 },
        { productId: "fish", price: 14000 },
        { productId: "beef", price: 33000 },
      ],
    },
  ];

  assert.equal(catalogForWarehouse(warehouse, tree, withItems)?.id, "c1");
  assert.deepEqual(allowedProductIdsForWarehouse(warehouse, tree, withItems), [
    "beef",
    "fish",
  ]);
  assert.deepEqual(allowedCategoriesForWarehouse(warehouse, tree, withItems), [
    "Meat",
    "Fish",
  ]);

  // Snapshot snake_case items and an empty catalog still work.
  const snake = [
    {
      id: "c2",
      branch_id: "area",
      categories: ["Meat"],
      items: [{ product_id: "beef", price: 33000 }],
    },
  ];
  assert.deepEqual(allowedProductIdsForWarehouse(warehouse, tree, snake), [
    "beef",
  ]);
  assert.deepEqual(
    allowedProductIdsForWarehouse(warehouse, tree, [
      { id: "c3", branchId: "area", categories: [], items: [] },
    ]),
    [],
  );

  // No catalog (or a main warehouse with no Area) means no filtering.
  assert.equal(catalogForWarehouse(warehouse, tree, []), null);
  assert.equal(allowedProductIdsForWarehouse(warehouse, tree, []), null);
  assert.equal(allowedCategoriesForWarehouse(warehouse, tree, []), null);
  const main = { id: "w2", name: "Main warehouse", priceGroup: "Default" };
  assert.equal(allowedProductIdsForWarehouse(main, tree, withItems), null);
});

test("branch helpers resolve Toub/Shop and Province/Phnom Penh above a branch", () => {
  const rows = [
    { id: "co", kind: "company", parentId: null },
    { id: "toub", kind: "unit", parentId: "co", unitType: "toub" },
    { id: "shop", kind: "unit", parentId: "co", unitType: "shop" },
    { id: "pp", kind: "area", parentId: "toub", areaType: "phnom_penh" },
    { id: "prov", kind: "area", parentId: "shop", area_type: "province" },
    { id: "b1", kind: "branch", parentId: "pp" },
    { id: "b2", kind: "branch", parentId: "prov" },
    { id: "main", kind: "branch", parentId: null },
  ];

  assert.deepEqual(branchUnitArea(rows[5], rows), {
    unitType: "toub",
    areaType: "phnom_penh",
  });
  assert.deepEqual(branchUnitArea(rows[6], rows), {
    unitType: "shop",
    areaType: "province",
  });
  assert.deepEqual(branchUnitArea(rows[7], rows), {
    unitType: "",
    areaType: "",
  });
});
