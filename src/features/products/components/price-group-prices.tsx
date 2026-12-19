"use client";
import { useMemo, useState } from "react";
import { NumberInput } from "@/components/ui/fields";
import { useCollection } from "@/data/collections";
import { isAreaPriceGroup } from "@/features/settings/branch-tree";
import { usePermissions } from "@/features/settings/permissions";
import { useLanguage } from "@/i18n";
import {
  currencySymbol,
  formatMoney,
  fromTyped,
  toTyped,
} from "@/lib/format";
import { notify } from "@/lib/toast";
import { savePriceGroupPrices } from "../actions";
import { useProducts } from "../store";

/** Riel amount typed in the default currency; blank means "product price". */
function GroupPriceInput({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="input-affix">
      <NumberInput
        className="form-control"
        min={0}
        step="any"
        placeholder="—"
        value={value > 0 ? toTyped(value) : ""}
        onChange={(next) => onChange(Math.max(0, fromTyped(next)))}
      />
      <span>{currencySymbol()}</span>
    </div>
  );
}

/** Every product's selling price in one price group (Settings → Price Groups). */
export function PriceGroupPrices({
  group,
  onClose,
}: {
  group: string;
  onClose: () => void;
}) {
  const { l, t } = useLanguage();
  const { can } = usePermissions();
  const { products } = useProducts();
  const { rows: areaCatalogs } = useCollection("areaCatalogs");
  const canView = can("products.view");
  const locked = isAreaPriceGroup(group, areaCatalogs);
  const editable = canView && can("products.price") && !locked;
  const [search, setSearch] = useState("");
  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries(
      products.map((product) => [
        product.id,
        (product.prices ?? []).find((row) => row.group === group)?.price ?? 0,
      ]),
    ),
  );
  const rows = useMemo(() => {
    const term = search.toLowerCase().trim();
    return products.filter(
      (product) =>
        !term || `${product.sku} ${product.name}`.toLowerCase().includes(term),
    );
  }, [products, search]);

  if (!canView)
    return (
      <p>
        {l([
          "Your group cannot view products.",
          "ក្រុមរបស់អ្នកមិនអាចមើលទំនិញបានទេ។",
        ])}
      </p>
    );

  return (
    <>
      {locked ? (
        <p className="alert alert-info">
          {l([
            `This price group belongs to an Area catalog. Change its prices in Settings → Organization → Level 2 (Toub/Shop) → choose the Area → Products & Prices.`,
            `ក្រុមតម្លៃនេះជារបស់កាតាឡុកតំបន់។ សូមកែតម្លៃនៅ Settings → Organization → កម្រិត២ (តូប/ហាង) → ជ្រើសតំបន់ → Products & Prices។`,
          ])}
        </p>
      ) : (
        <p className="modal-intro">
          {l([
            `Set the price shops using the "${group}" price group sell at. Leave a product empty to use its product price. Sales data stays shared.`,
            `កំណត់តម្លៃដែលហាងដែលប្រើក្រុមតម្លៃ "${group}" លក់។ ទុកទំនិញទទេ ដើម្បីប្រើតម្លៃលក់ធម្មតារបស់វា។ ទិន្នន័យលក់នៅរួមគ្នាដដែល។`,
          ])}
        </p>
      )}
      <div className="form-actions">
        <input
          className="form-control"
          value={search}
          placeholder={l(["Search product", "ស្វែងរកទំនិញ"])}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      <div className="data-table-wrap">
        <table className="data-table compact">
          <thead>
            <tr>
              <th>{l(["Product", "ទំនិញ"])}</th>
              <th className="align-right">
                {l(["Product price", "តម្លៃលក់ធម្មតា"])}
              </th>
              <th className="align-right">{group}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((product) => (
              <tr key={product.id}>
                <td>
                  {product.name}
                  <small> {product.sku}</small>
                </td>
                <td className="align-right">{formatMoney(product.price)}</td>
                <td className="align-right">
                  {editable ? (
                    <GroupPriceInput
                      value={values[product.id] ?? 0}
                      onChange={(value) =>
                        setValues((old) => ({
                          ...old,
                          [product.id]: value,
                        }))
                      }
                    />
                  ) : values[product.id] > 0 ? (
                    formatMoney(values[product.id])
                  ) : (
                    "—"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="button-row form-actions">
        <button type="button" className="btn btn-default" onClick={onClose}>
          {t.close}
        </button>
        {editable && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              savePriceGroupPrices(group, values);
              notify(t.saved);
              onClose();
            }}
          >
            {l(["Save prices", "រក្សាទុកតម្លៃ"])}
          </button>
        )}
      </div>
    </>
  );
}
