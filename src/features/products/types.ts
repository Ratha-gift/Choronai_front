/** Built-in categories; any code from Settings → Categories is also allowed. */
export type Category = "Meat" | "Fish" | "Other" | (string & {});

export type ProductType = "standard" | "service" | "combo";

export type ProductSupplier = {
  supplier: string;
  partNumber: string;
  /** Riel. */
  price: number;
};

export type ComboItem = {
  productId: string;
  quantity: number;
  /** Component price inside the combo, riel (informational). */
  price: number;
};

/** A product's selling price inside one price group (warehouse shops). */
export type PriceGroupPrice = {
  /** Price group name, as chosen on the warehouse. */
  group: string;
  /** Riel. */
  price: number;
};

export type Promotion = {
  /** Promotion price, riel. */
  price: number;
  /** YYYY-MM-DD, inclusive; null/empty = open-ended. */
  start?: string | null;
  end?: string | null;
  /** Price group name; null = every price group. */
  group?: string | null;
  /** Level 3 Area branch id; null = every Area. */
  branchId?: string | null;
};

export type Product = {
  id: string;
  name: string;
  category: Category;
  /** Selling price per unit, riel. */
  price: number;
  image: string;
  sku: string;
  /** Label scale number printed on weight labels (digits only). */
  pluCode?: string | null;
  updatedAt: string | null;
  // Added after the first release; older saved products may not have them.
  cost?: number;
  quantity?: number;
  /** Balances keyed by [branch ID, warehouse ID]; quantity is the combined total. */
  stockByLocation?: Record<string, number>;
  /** Set when quantity came from a server page scoped to one warehouse. */
  stockWarehouseId?: string;
  alertQuantity?: number;
  unit?: string;
  type?: ProductType;
  brand?: string;
  subCategory?: string;
  saleUnit?: string;
  purchaseUnit?: string;
  /** Extra charge added on top of the price (packaging ...), riel. */
  additional?: number;
  /**
   * Legacy single promotion, kept for old saved rows and the promo_* columns.
   * New saves also write `promotions`; an array (even []) takes priority.
   */
  promotion?: Promotion | null;
  /**
   * Promotions with their own scope. `branchId` is a Level 3 Area id,
   * `group` a non-Area price group, and both empty every shop.
   */
  promotions?: Promotion[] | null;
  gallery?: string[];
  customFields?: string[];
  details?: string;
  invoiceDetails?: string;
  suppliers?: ProductSupplier[];
  /** Combo products only: the products sold together. */
  comboItems?: ComboItem[];
  /**
   * Selling prices for shops by price group. A warehouse's price group picks
   * the price its POS sells at; sales still go to the same shared data.
   */
  prices?: PriceGroupPrice[];
};
export type PriceChange = {
  id: string;
  productId: string;
  name: string;
  oldPrice: number;
  newPrice: number;
  actor: string;
  at: string;
};
export type Filter = "all" | Category;
