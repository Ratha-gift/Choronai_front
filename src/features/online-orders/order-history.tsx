"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { Select } from "@/components/ui/select";
import type { Row } from "@/data/types";
import { useLanguage } from "@/i18n";
import { formatDate, formatMoney, toNumber } from "@/lib/format";
import { listOnlineOrders, type OnlineOrder } from "./api";
import { errorMessage, warehouseLabel } from "./online-orders-page";
import { OrderSlip } from "./order-slip";
import { orderStatusLabel } from "./labels";

export function OrderHistory({ warehouses }: { warehouses: Row[] }) {
  const { l, t } = useLanguage();
  const [rows, setRows] = useState<OnlineOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [warehouseId, setWarehouseId] = useState("");
  const [status, setStatus] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [tick, setTick] = useState(0);
  const [slip, setSlip] = useState<OnlineOrder | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    listOnlineOrders({
      warehouseId: warehouseId || undefined,
      status: status || undefined,
      search: search || undefined,
      pageSize: 100,
    })
      .then((response) => {
        if (cancelled) return;
        const list = Array.isArray(response.rows) ? response.rows : [];
        setRows(list);
        setTotal(Number(response.total ?? list.length));
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err));
        setRows([]);
        setTotal(0);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [warehouseId, status, search, tick]);

  const statusOptions = [
    { value: "", label: l(["All statuses", "គ្រប់ស្ថានភាព"]) },
    ...(
      ["new", "preparing", "ready", "completed", "cancelled"] as const
    ).map((value) => ({
      value,
      label: l(orderStatusLabel(value)),
    })),
  ];

  return (
    <div className="order-history">
      <form
        className="order-history-filters"
        onSubmit={(event) => {
          event.preventDefault();
          const next = searchInput.trim();
          if (next === search) setTick((value) => value + 1);
          else setSearch(next);
        }}
      >
        <div className="inline-control">
          <span>{l(["Branch", "សាខា"])}</span>
          <Select
            ariaLabel={l(["Branch", "សាខា"])}
            value={warehouseId}
            options={[
              { value: "", label: l(["All branches", "គ្រប់សាខា"]) },
              ...warehouses.map((row) => ({
                value: String(row.id),
                label: warehouseLabel(row),
              })),
            ]}
            onChange={setWarehouseId}
          />
        </div>
        <div className="inline-control">
          <span>{l(["Status", "ស្ថានភាព"])}</span>
          <Select
            ariaLabel={l(["Status", "ស្ថានភាព"])}
            noSearch
            value={status}
            options={statusOptions}
            onChange={setStatus}
          />
        </div>
        <div className="inline-control order-history-search">
          <input
            className="form-control"
            type="search"
            aria-label={l(["Search orders", "ស្វែងរកការកម្មង់"])}
            placeholder={l([
              "Reference, customer or phone…",
              "លេខយោង អតិថិជន ឬទូរស័ព្ទ…",
            ])}
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
          />
          <button type="submit" className="btn btn-primary">
            <Icon name="search" size={14} /> {t.searchLabel}
          </button>
        </div>
        <button
          type="button"
          className="btn btn-default"
          disabled={loading}
          onClick={() => setTick((value) => value + 1)}
        >
          <Icon name="refresh" size={14} /> {l(["Refresh", "ធ្វើឱ្យស្រស់"])}
        </button>
      </form>

      {error && (
        <p className="order-error" role="alert">
          {error}
        </p>
      )}

      <div className={`table-responsive order-history-table${loading ? " is-loading" : ""}`}>
        <table className="data-table compact">
          <thead>
            <tr>
              <th>{t.referenceNo}</th>
              <th>{t.date}</th>
              <th>{l(["Branch", "សាខា"])}</th>
              <th>{l(["Customer", "អតិថិជន"])}</th>
              <th>{l(["Items", "ទំនិញ"])}</th>
              <th>{t.grandTotal}</th>
              <th>{l(["Status", "ស្ថានភាព"])}</th>
              <th>{l(["Sale", "ការលក់"])}</th>
              <th>{l(["Taken by", "អ្នកបញ្ចូល"])}</th>
              <th className="actions-col">{t.actions}</th>
            </tr>
          </thead>
          <tbody>
            {loading && !rows.length ? (
              <tr>
                <td colSpan={10} className="no-data">
                  {l(["Loading orders…", "កំពុងផ្ទុកការកម្មង់…"])}
                </td>
              </tr>
            ) : !rows.length ? (
              <tr>
                <td colSpan={10} className="no-data">
                  {l(["No orders found.", "រកមិនឃើញការកម្មង់ទេ។"])}
                </td>
              </tr>
            ) : (
              rows.map((order) => (
                <tr key={order.id}>
                  <td className="nowrap">
                    <b>{order.reference}</b>
                  </td>
                  <td className="nowrap">{formatDate(order.createdAt, true)}</td>
                  <td>
                    {[order.warehouse, order.branch]
                      .filter(Boolean)
                      .join(" · ") || "—"}
                  </td>
                  <td className="align-left">
                    {order.customerName || order.customer || "—"}
                    {order.customerPhone && (
                      <small className="order-line-code">
                        {" "}
                        {order.customerPhone}
                      </small>
                    )}
                  </td>
                  <td>{order.items.length}</td>
                  <td className="align-right nowrap">
                    {formatMoney(toNumber(order.grandTotal))}
                  </td>
                  <td>
                    <span className={`status-pill status-${order.status}`}>
                      {l(orderStatusLabel(order.status))}
                    </span>
                    {order.status === "cancelled" && order.cancelReason && (
                      <small className="order-line-code">
                        {" "}
                        {order.cancelReason}
                      </small>
                    )}
                  </td>
                  <td>
                    {order.saleReference ? (
                      <b>{order.saleReference}</b>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>{order.createdBy || "—"}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-default btn-xs"
                      onClick={() => setSlip(order)}
                    >
                      <Icon name="print" size={13} />{" "}
                      {l(["Slip", "សន្លឹក"])}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span className="order-count">
          {l([
            `Showing ${rows.length} of ${total} orders`,
            `បង្ហាញ ${rows.length} ក្នុងចំណោម ${total} ការកម្មង់`,
          ])}
        </span>
      </div>

      {slip && (
        <OrderSlip
          key={slip.id}
          order={slip}
          onClose={() => setSlip(null)}
        />
      )}
    </div>
  );
}
