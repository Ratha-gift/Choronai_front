/** Calls the Laravel API through the Next.js backend proxy (cookie auth). */

const BASE = "/api/backend";

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (typeof init.body === "string") headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(`${BASE}/${path}`, {
      ...init,
      headers,
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError("Cannot reach the server. Check your connection.", 0);
  }
  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!response.ok) {
    const body = data as {
      message?: string;
      errors?: Record<string, string[] | string>;
    } | null;
    const first = body?.errors
      ? Object.values(body.errors)
          .flat()
          .find((value) => typeof value === "string" && value.trim())
      : undefined;
    const message =
      (typeof first === "string" && first) ||
      (typeof body?.message === "string" && body.message) ||
      (response.status === 401
        ? "Your session has expired. Please sign in again."
        : `Request failed (${response.status})`);
    throw new ApiError(message, response.status);
  }
  return data as T;
}

const post = <T>(path: string, body?: unknown) =>
  call<T>(path, {
    method: "POST",
    body: JSON.stringify(body ?? {}),
  });

const query = (params: Record<string, string | number | undefined>) => {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
};

export type OnlineOrderStatus =
  | "new"
  | "preparing"
  | "ready"
  | "completed"
  | "cancelled";

/** Order / Shop channel printed on the paper order form. */
export type OrderChannel = "online" | "app" | "live";

export type OnlineOrderItem = {
  productId: string;
  name?: string;
  unit?: string;
  quantity: number;
  price: number;
  cost?: number;
  /** Prep choices for this line (slice, sugar, ...). */
  note?: string | null;
};

export type OnlineOrder = {
  id: string;
  reference: string;
  warehouseId: string;
  warehouse?: string | null;
  branch?: string | null;
  customerId?: string | null;
  customer?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  channel?: OrderChannel | string | null;
  deliveryAddress?: string | null;
  houseNo?: string | null;
  streetNo?: string | null;
  note?: string | null;
  items: OnlineOrderItem[];
  total: number;
  orderTax: number;
  discount: number;
  shipping: number;
  totalBeforeRounding: number;
  grandTotal: number;
  status: OnlineOrderStatus;
  warnings: string[];
  slipPrintedAt?: string | null;
  slipPrintedBy?: string | null;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  readyBy?: string | null;
  readyAt?: string | null;
  completedBy?: string | null;
  completedAt?: string | null;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  saleId?: string | null;
  saleReference?: string | null;
  createdBy?: string | null;
  createdById?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type FeedResponse = {
  orders: OnlineOrder[];
  serverTime?: string;
};

export type SaleRecord = {
  id?: string;
  date: string;
  reference: string;
  items: {
    productId?: string;
    code?: string;
    name: string;
    unit?: string;
    quantity: number;
    price: number;
    cost?: number;
  }[];
  total?: number;
  discount?: number;
  orderTax?: number;
  shipping?: number;
  grandTotal: number;
  paid: number;
  tendered?: number;
  changeDue?: number;
  roundCash?: boolean;
  paymentMethod?: string;
  payments?: {
    id?: string | number;
    method: string;
    amount?: number;
    tenderedRiel?: number;
    tenderedUsd?: number;
  }[];
  customer?: string | null;
  warehouse?: string | null;
  createdBy?: string | null;
  [key: string]: unknown;
};

export type CurrentRegister = {
  id: string;
  warehouseId: string;
  warehouse?: string | null;
  status?: string;
  openedAt?: string | null;
  [key: string]: unknown;
};

export type CreateOrderBody = {
  warehouseId: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  channel?: OrderChannel;
  deliveryAddress?: string;
  houseNo?: string;
  streetNo?: string;
  note?: string;
  items: {
    productId: string;
    quantity: number;
    price?: number;
    note?: string;
  }[];
  orderTax?: number;
  discount?: number;
  shipping?: number;
};

export type ConfirmPaymentBody = {
  date?: string;
  note?: string;
  payment: {
    method: string;
    tenderedRiel?: number;
    tenderedUsd?: number;
    rate?: number;
    round?: boolean;
  };
  payments?: { method: string; amount: number }[];
};

export const createOnlineOrder = (body: CreateOrderBody) =>
  post<OnlineOrder>("online-orders", body);

export const fetchFeed = (warehouseId?: string) =>
  call<FeedResponse>(`online-orders/feed${query({ warehouse_id: warehouseId })}`);

export const acceptOnlineOrder = (id: string) =>
  post<OnlineOrder>(`online-orders/${id}/accept`);

export const readyOnlineOrder = (id: string) =>
  post<OnlineOrder>(`online-orders/${id}/ready`);

export const cancelOnlineOrder = (id: string, reason?: string) =>
  post<OnlineOrder>(`online-orders/${id}/cancel`, { reason });

export const claimOrderSlip = (id: string) =>
  post<{ claimed: boolean; order: OnlineOrder }>(
    `online-orders/${id}/slip-printed`,
  );

export const releaseOrderSlip = (id: string) =>
  post<OnlineOrder>(`online-orders/${id}/release-slip`);

export const confirmOrderPayment = (id: string, body: ConfirmPaymentBody) =>
  post<{ order: OnlineOrder; sale: SaleRecord }>(
    `online-orders/${id}/confirm-payment`,
    body,
  );

export const listOnlineOrders = (params: {
  warehouseId?: string;
  status?: string;
  search?: string;
  from?: string;
  to?: string;
  pageSize?: number;
}) =>
  call<{ rows: OnlineOrder[]; total: number }>(
    `online-orders${query({
      warehouse_id: params.warehouseId,
      status: params.status,
      search: params.search,
      from: params.from,
      to: params.to,
      page_size: params.pageSize ?? 100,
      sort: "created_at",
      direction: "desc",
    })}`,
  );

export const getCurrentRegister = () =>
  call<{ register: CurrentRegister | null }>("registers/current");

export const openRegister = (body: {
  warehouseId: string;
  cashInHand: number;
  openNote?: string;
}) => post<CurrentRegister>("registers/open", body);
