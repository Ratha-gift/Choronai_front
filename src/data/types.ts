export type Row = { id: string } & Record<string, unknown>;

export type LineItem = {
  productId: string;
  code: string;
  name: string;
  unit: string;
  quantity: number;
  /** Unit cost for stock receive / issue, unit price for sales. Riel. */
  price: number;
  /** The product's cost when the sale was made (snapshot for reports). */
  cost?: number;
  productDiscount?: {
    /** Percentage when true, riel when false. */
    percent: boolean;
    value: number;
  };
  expiry?: string;
  /** Stock issue write-off: this line removes one specific expiry batch. */
  batchExact?: boolean;
  /** Stock adjustments: this line moves a batch to a new expiry date. */
  expiryChanged?: boolean;
  /** Stock adjustments: the batch's expiry before the change ("" = no expiry). */
  previousExpiry?: string | null;
  /** Sales: the expiry batches this line took (the shortest expiry leaves first). */
  expiries?: { expiry: string | null; quantity: number }[];
  /** Quantity adjustments only. */
  type?: "addition" | "subtraction";
  /** Stock adjustments: the stock on hand before this adjustment, captured
   * when it was saved, so the detail/print can show Current → Quantity →
   * Balance accurately even after later movements. */
  currentStock?: number;
  /** Stock adjustments: why this line changed. */
  description?: string;
  /** Stock adjustments: reason code (see transactions/reasons.ts). */
  reason?: string;
  /** Sale returns: false when the goods do not go back into stock (spoiled). */
  returnStock?: boolean;
};

/** One payment towards a sale (a sale can be paid in several parts). */
export type Payment = {
  id: string;
  date: string;
  reference: string;
  method: string;
  /** Riel. */
  amount: number;
  note?: string;
  createdBy: string;
};

export type Transaction = Row & {
  date: string;
  reference: string;
  referenceTo?: string;
  branch?: string;
  /** Stock issue: the branch the goods go to. */
  toBranch?: string;
  warehouse?: string;
  customer?: string;
  supplier?: string;
  items: LineItem[];
  total: number;
  orderTax: number;
  discount: number;
  generalDiscountPercent?: number;
  shipping: number;
  /** Sale returns: fee kept from the refund. */
  surcharge?: number;
  /** Sale returns: how the money was given back (Cash, QR, Card, Bank transfer). */
  refundMethod?: string;
  grandTotal: number;
  /** Cash goes by the 100 ៛ note: what the customer was charged and given back. */
  totalBeforeRounding?: number;
  rounding?: number;
  /** False when paid by USD/QR/card: the total is charged exactly. */
  roundCash?: boolean;
  tendered?: number;
  changeBeforeRounding?: number;
  changeDue?: number;
  paid: number;
  returned: number;
  balance: number;
  paymentStatus: string;
  status: string;
  note?: string;
  createdBy: string;
  /** POS sales: how it was paid and the cashier register it belongs to. */
  paymentMethod?: string;
  registerId?: string;
  /** Sales: every payment; older sales only have `paid` + `paymentMethod`. */
  payments?: Payment[];
  /** POS sales a manager should look at (stock below zero, expired batch, …). */
  needsReview?: boolean;
  reviewReason?: string;
  /** True when the sale was created by Online Orders → Confirm Payment. */
  online?: boolean;
};
