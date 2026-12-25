"use client";
import { RecordHistory } from "@/components/layout/audit-log";
import { NativeSelect } from "@/components/ui/select";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { Box } from "@/components/ui/box";
import { Field, NumberInput } from "@/components/ui/fields";
import { useCollection, type CollectionName } from "@/data/collections";
import type { Row } from "@/data/types";
import {
  depthOf,
  descendantIds,
  isAreaPriceGroup,
  kindOf,
  treeOrder,
} from "@/features/settings/branch-tree";
import { resources } from "@/features/resources";
import {
  ResourceForm,
  initialValues,
} from "@/features/resources/resource-form";
import { useLanguage, type Label } from "@/i18n";
import {
  currencySymbol,
  formatMoney,
  formatNumber,
  fromTyped,
  toNumber,
  toTyped,
} from "@/lib/format";
import { prepareImage } from "@/lib/image";
import { blobToDataUrl } from "@/lib/upload";
import { usePermissions } from "@/features/settings/permissions";
import { notify } from "@/lib/toast";
import { nextSku, saveProduct } from "../actions";
import {
  legacyPromotionProjection,
  productPromotions,
} from "../promotion";
import {
  productCost,
  productStock,
  productUnit,
  tracksStock,
  useProducts,
} from "../store";
import type {
  ComboItem,
  Product,
  ProductSupplier,
  ProductType,
  Promotion,
} from "../types";

const MAX_GALLERY = 4;
const CUSTOM_FIELDS = 6;
const NO_SUPPLIER: ProductSupplier = { supplier: "", partNumber: "", price: 0 };

type QuickAdd = "brand" | "category" | "unit";
const QUICK_ADD: Record<
  QuickAdd,
  { resource: string; collection: CollectionName; value: string }
> = {
  brand: { resource: "settings/brands", collection: "brands", value: "name" },
  category: {
    resource: "settings/categories",
    collection: "categories",
    value: "code",
  },
  unit: { resource: "settings/units", collection: "units", value: "code" },
};

type NumberOrBlank = number | "";
const num = (value: string): NumberOrBlank =>
  value === "" ? "" : toNumber(value);

const rowText = (value: unknown) =>
  value === null || value === undefined ? "" : String(value).trim();

type PromotionScope = "all" | "area" | "group";
type PromotionDraft = {
  price: NumberOrBlank;
  start: string;
  end: string;
  scope: PromotionScope;
  areaId: string;
  group: string;
};

const ORG_KIND_LABEL: Record<string, Label> = {
  company: ["Company", "ក្រុមហ៊ុន"],
  unit: ["Unit", "កម្រិត២"],
  area: ["Area", "តំបន់"],
};

function areaIdsUnder(row: Row, rows: Row[], areas: Row[]) {
  const ids = new Set(descendantIds(String(row.id), rows));
  return areas
    .filter((area) => ids.has(String(area.id)))
    .map((area) => String(area.id));
}

/** Level 3 Area ids whose catalog currently includes this product. */
function areasForProduct(productId: string | undefined, catalogs: Row[]) {
  if (!productId) return [];
  const out: string[] = [];
  for (const catalog of catalogs) {
    const items = Array.isArray(catalog.items) ? catalog.items : [];
    const included = items.some((item) => {
      if (!item || typeof item !== "object") return false;
      const row = item as Record<string, unknown>;
      return rowText(row.productId ?? row.product_id) === productId;
    });
    if (!included) continue;
    const areaId = rowText(catalog.branchId ?? catalog.branch_id);
    if (areaId && !out.includes(areaId)) out.push(areaId);
  }
  return out;
}

function promotionRowsFrom(
  product: Product | undefined,
  catalogs: Row[],
): PromotionDraft[] {
  if (!product) return [];
  return productPromotions(product).map((promo) => {
    let areaId = rowText(promo.branchId);
    let group = rowText(promo.group);
    if (!areaId && group) {
      // Older Area price groups are the same scope as their Area.
      const catalog = catalogs.find(
        (row) => rowText(row.priceGroup ?? row.price_group) === group,
      );
      if (catalog) {
        areaId = rowText(catalog.branchId ?? catalog.branch_id);
        if (areaId) group = "";
      }
    }
    return {
      price: promo.price as NumberOrBlank,
      start: promo.start ?? "",
      end: promo.end ?? "",
      scope: areaId ? "area" : group ? "group" : "all",
      areaId,
      group,
    };
  });
}

function formFrom(
  product?: Product,
  initialAreas: string[] = [],
  catalogs: Row[] = [],
) {
  return {
    type: (product?.type ?? "standard") as ProductType,
    sku: product?.sku ?? "",
    pluCode: product?.pluCode ?? "",
    name: product?.name ?? "",
    brand: product?.brand ?? "",
    category: product?.category ?? "",
    subCategory: product?.subCategory ?? "",
    unit: product ? productUnit(product) : "",
    saleUnit: product?.saleUnit ?? "",
    purchaseUnit: product?.purchaseUnit ?? "",
    cost: (product ? productCost(product) : "") as NumberOrBlank,
    price: (product?.price ?? "") as NumberOrBlank,
    additional: product?.additional ?? 0,
    promotions: promotionRowsFrom(product, catalogs),
    appliesTo: initialAreas,
    appliesTouched: false,
    trackAlert: (product?.alertQuantity ?? 0) > 0,
    alertQuantity: (product?.alertQuantity ?? "") as NumberOrBlank,
    openingStock: "" as NumberOrBlank,
    image: product?.image ?? "",
    gallery: product?.gallery ?? [],
    showCustom: (product?.customFields ?? []).some(Boolean),
    customFields: Array.from(
      { length: CUSTOM_FIELDS },
      (_, i) => product?.customFields?.[i] ?? "",
    ),
    details: product?.details ?? "",
    invoiceDetails: product?.invoiceDetails ?? "",
    suppliers: product?.suppliers?.length ? product.suppliers : [NO_SUPPLIER],
    comboItems: product?.comboItems ?? ([] as ComboItem[]),
  };
}
type Form = ReturnType<typeof formFrom>;

/**
 * An amount typed in the default currency (៛ or $, System Settings) with its
 * sign. The form keeps riel, as everything is stored.
 */
function MoneyInput({
  value,
  onChange,
  required,
  min = 0,
}: {
  value: NumberOrBlank;
  onChange: (value: NumberOrBlank) => void;
  required?: boolean;
  min?: number;
}) {
  return (
    <div className="input-affix">
      <NumberInput
        className="form-control"
        min={min > 0 ? toTyped(min) || 0.01 : 0}
        step="any"
        required={required}
        value={value === "" ? "" : toTyped(value)}
        onChange={(next) => onChange(fromTyped(next))}
      />
      <span>{currencySymbol()}</span>
    </div>
  );
}

/** Full-page product form (WeERP "Add Product"), also used for editing. */
export function ProductFormPage({ productId }: { productId?: string }) {
  const { l, t } = useLanguage();
  const router = useRouter();
  const { products } = useProducts();
  // Group Permissions: "Product Cost" shows the cost; "Product Price" lets
  // the user change the price of an existing product.
  const { can } = usePermissions();
  const showCost = can("products.cost");
  const canAssign = can("catalog.assign");
  const canOpenStock = can("stock.add") && can("stock.approve");
  const existing = productId
    ? products.find((product) => product.id === productId)
    : undefined;
  const brands = useCollection("brands");
  const categories = useCollection("categories");
  const units = useCollection("units");
  const priceGroups = useCollection("priceGroups");
  const suppliers = useCollection("suppliers");
  const areaCatalogs = useCollection("areaCatalogs");
  const branches = useCollection("branches");
  const [form, setForm] = useState(() =>
    formFrom(
      existing,
      areasForProduct(existing?.id, areaCatalogs.rows),
      areaCatalogs.rows,
    ),
  );
  const formRef = useRef(form);
  const [quickAdd, setQuickAdd] = useState<QuickAdd | null>(null);
  const [comboSearch, setComboSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const pendingImages = useRef<Set<Promise<void>>>(new Set());
  const singlePickSeq = useRef(0);
  const set = (patch: Partial<Form>) => {
    const next = { ...formRef.current, ...patch };
    formRef.current = next;
    setForm(next);
  };
  // Catalogs may arrive after the first render; fill the tree until the user edits it.
  const membershipKey = existing?.id
    ? areasForProduct(existing.id, areaCatalogs.rows).join("|")
    : "";
  useEffect(() => {
    if (!existing?.id || formRef.current.appliesTouched) return;
    const nextAreas = membershipKey ? membershipKey.split("|") : [];
    if (nextAreas.join("|") === formRef.current.appliesTo.join("|")) return;
    set({ appliesTo: nextAreas });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [membershipKey, existing?.id]);
  const trackPick = (job: Promise<void>) => {
    pendingImages.current.add(job);
    void job.finally(() => pendingImages.current.delete(job));
  };

  const isCombo = form.type === "combo";
  const stocked = form.type === "standard";

  const selectedCategory = categories.rows.find(
    (row) => row.code === form.category,
  );
  const subCategories = categories.rows.filter(
    (row) =>
      selectedCategory && row.parent && row.parent === selectedCategory.name,
  );
  const unitOptions = useMemo(
    () => units.rows.filter((row) => form.unit && row.baseUnit === form.unit),
    [units.rows, form.unit],
  );

  // Combos may contain standard products only (WeERP: "without variants").
  const comboChoices = products.filter(
    (product) =>
      tracksStock(product) &&
      product.id !== existing?.id &&
      `${product.sku} ${product.name}`
        .toLowerCase()
        .includes(comboSearch.toLowerCase().trim()),
  );
  const comboTotal = form.comboItems.reduce(
    (sum, item) => sum + item.price * item.quantity,
    0,
  );
  const comboCost = form.comboItems.reduce((sum, item) => {
    const part = products.find((product) => product.id === item.productId);
    return sum + (part ? productCost(part) : 0) * item.quantity;
  }, 0);

  const price = toNumber(form.price);
  const branchRows = branches.rows;
  const areaRows = branchRows.filter((row) => kindOf(row) === "area");
  const orgRows = treeOrder(branchRows).filter(
    (row) => kindOf(row) !== "branch",
  );
  const branchById = new Map(
    branchRows.map((row) => [String(row.id), row] as const),
  );
  const promoGroupOptions = priceGroups.rows
    .map((row) => String(row.name ?? ""))
    .filter(
      (name) =>
        name && !isAreaPriceGroup(name, areaCatalogs.rows),
    );

  if (productId && !existing)
    return (
      <div className="box">
        <p className="no-data">
          {l(["This product no longer exists.", "មុខទំនិញនេះលែងមានហើយ។"])}
        </p>
      </div>
    );

  function addPromotion() {
    const current = formRef.current;
    if (current.promotions.length >= 20) return;
    set({
      promotions: [
        ...current.promotions,
        {
          price: "",
          start: "",
          end: "",
          scope: "all",
          areaId: "",
          group: "",
        },
      ],
    });
  }

  function changePromotion(index: number, patch: Partial<PromotionDraft>) {
    const current = formRef.current;
    set({
      promotions: current.promotions.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  }

  function removePromotion(index: number) {
    const current = formRef.current;
    set({
      promotions: current.promotions.filter((_, i) => i !== index),
    });
  }

  function toggleOrg(row: Row) {
    if (!canAssign || kindOf(row) === "branch") return;
    const targets = areaIdsUnder(row, branchRows, areaRows);
    if (!targets.length) return;
    const current = formRef.current;
    const chosen = new Set(current.appliesTo);
    const allChosen = targets.every((id) => chosen.has(id));
    for (const id of targets) {
      if (allChosen) chosen.delete(id);
      else chosen.add(id);
    }
    set({
      appliesTo: areaRows
        .map((area) => String(area.id))
        .filter((id) => chosen.has(id)),
      appliesTouched: true,
    });
  }

  function addComboItem(product: Product) {
    setComboSearch("");
    set({
      comboItems: form.comboItems.some((item) => item.productId === product.id)
        ? form.comboItems.map((item) =>
            item.productId === product.id
              ? { ...item, quantity: item.quantity + 1 }
              : item,
          )
        : [
            ...form.comboItems,
            { productId: product.id, quantity: 1, price: product.price },
          ],
    });
  }

  function pickImage(files: FileList | null, gallery = false) {
    if (!files?.length) return;
    if (!gallery) {
      const file = files[0];
      const pick = ++singlePickSeq.current;
      const job = (async () => {
        try {
          const blob = await prepareImage(file);
          if (pick !== singlePickSeq.current) return;
          const url = await blobToDataUrl(blob);
          if (pick !== singlePickSeq.current) return;
          // Kept inline until the workspace commit stores it in R2, so saving
          // never waits for the upload round trip.
          set({ image: url });
        } catch {
          if (pick === singlePickSeq.current)
            notify(
              l(["That file is not an image", "ឯកសារនោះមិនមែនជារូបភាពទេ"]),
              "error",
            );
        }
      })();
      trackPick(job);
      return;
    }
    const chosen = [...files];
    const job = (async () => {
      try {
        const room = MAX_GALLERY - formRef.current.gallery.length;
        if (room <= 0 || chosen.length > room)
          notify(
            l([
              `Up to ${MAX_GALLERY} gallery images`,
              `រូបភាពវិចិត្រសាលអតិបរមា ${MAX_GALLERY}`,
            ]),
            "error",
          );
        if (room <= 0) return;
        const blobs = await Promise.all(
          chosen.slice(0, room).map((file) => prepareImage(file, 720)),
        );
        const urls = await Promise.all(
          blobs.map((blob) => blobToDataUrl(blob)),
        );
        const latest = formRef.current;
        const space = Math.max(0, MAX_GALLERY - latest.gallery.length);
        set({ gallery: [...latest.gallery, ...urls.slice(0, space)] });
      } catch {
        notify(
          l(["That file is not an image", "ឯកសារនោះមិនមែនជារូបភាពទេ"]),
          "error",
        );
      }
    })();
    trackPick(job);
  }

  async function submit() {
    if (saving) return;
    setSaving(true);
    try {
      // A photo selected just before pressing Save finishes resizing first.
      while (pendingImages.current.size)
        await Promise.all([...pendingImages.current]);
      const current = formRef.current;
      const nowIsCombo = current.type === "combo";
      const nowStocked = current.type === "standard";
      const nowPrice = toNumber(current.price);
      const nowCost = nowIsCombo
        ? current.comboItems.reduce((sum, item) => {
            const part = products.find(
              (product) => product.id === item.productId,
            );
            return sum + (part ? productCost(part) : 0) * item.quantity;
          }, 0)
        : toNumber(current.cost);
      const sku = current.sku.trim();
      if (
        products.some(
          (product) => product.sku === sku && product.id !== existing?.id,
        )
      )
        return notify(
          l([
            "This product code is already used",
            "កូដមុខទំនិញនេះត្រូវបានប្រើរួចហើយ",
          ]),
          "error",
        );
      const pluCode = current.pluCode.trim();
      if (pluCode && !/^\d{1,10}$/.test(pluCode))
        return notify(
          l([
            "The PLU must be digits only (up to 10)",
            "PLU ត្រូវជាលេខតែប៉ុណ្ណោះ (មិនលើស 10 ខ្ទង់)",
          ]),
          "error",
        );
      if (
        pluCode &&
        products.some(
          (product) =>
            String(product.pluCode ?? "") === pluCode &&
            product.id !== existing?.id,
        )
      )
        return notify(
          l([
            "This PLU is already used by another product",
            "PLU នេះត្រូវបានប្រើដោយទំនិញផ្សេងរួចហើយ",
          ]),
          "error",
        );
      if (nowIsCombo && !current.comboItems.length)
        return notify(
          l([
            "Add at least one product to the combo",
            "សូមបន្ថែមមុខទំនិញយ៉ាងហោចណាស់មួយទៅកញ្ចប់",
          ]),
          "error",
        );
      if (nowPrice <= 0)
        return notify(
          l(["Enter a price above 0", "សូមបញ្ចូលតម្លៃធំជាង 0"]),
          "error",
        );
      const promotions: Promotion[] = [];
      if (!nowIsCombo) {
        for (let i = 0; i < current.promotions.length; i++) {
          const row = current.promotions[i];
          const number = `#${i + 1}`;
          const promoPrice = Math.round(toNumber(row.price));
          if (!Number.isFinite(promoPrice) || promoPrice < 1)
            return notify(
              l([
                `Promotion ${number}: enter a price above 0`,
                `ប្រូម៉ូសិន ${number}៖ សូមបញ្ចូលតម្លៃធំជាង 0`,
              ]),
              "error",
            );
          if (!row.start || !row.end)
            return notify(
              l([
                `Promotion ${number}: choose start and end dates`,
                `ប្រូម៉ូសិន ${number}៖ សូមជ្រើសថ្ងៃចាប់ផ្ដើម និងថ្ងៃបញ្ចប់`,
              ]),
              "error",
            );
          if (row.end < row.start)
            return notify(
              l([
                `Promotion ${number}: end date must be on or after start date`,
                `ប្រូម៉ូសិន ${number}៖ ថ្ងៃបញ្ចប់ត្រូវស្មើ ឬក្រោយថ្ងៃចាប់ផ្ដើម`,
              ]),
              "error",
            );
          if (row.scope === "area" && !row.areaId)
            return notify(
              l([
                `Promotion ${number}: choose an Area`,
                `ប្រូម៉ូសិន ${number}៖ សូមជ្រើសតំបន់`,
              ]),
              "error",
            );
          if (row.scope === "group" && !row.group)
            return notify(
              l([
                `Promotion ${number}: choose a Price Group`,
                `ប្រូម៉ូសិន ${number}៖ សូមជ្រើសក្រុមតម្លៃ`,
              ]),
              "error",
            );
          const branchId = row.scope === "area" ? row.areaId : null;
          const group = row.scope === "group" ? row.group : null;
          const scope = branchId
            ? `area:${branchId}`
            : group
              ? `group:${group}`
              : "all";
          for (let j = 0; j < promotions.length; j++) {
            const other = promotions[j];
            const otherScope = other.branchId
              ? `area:${other.branchId}`
              : other.group
                ? `group:${other.group}`
                : "all";
            if (
              otherScope === scope &&
              String(other.start ?? "") <= row.end &&
              row.start <= String(other.end ?? "")
            )
              return notify(
                l([
                  `Promotion ${number}: overlaps with promotion #${j + 1} in the same place`,
                  `ប្រូម៉ូសិន ${number}៖ ត្រួតគ្នាជាមួយប្រូម៉ូសិន #${j + 1} នៅកន្លែងតែមួយ`,
                ]),
                "error",
              );
          }
          promotions.push({
            price: promoPrice,
            start: row.start,
            end: row.end,
            group,
            branchId,
          });
        }
      }
      const legacyPromotion = nowIsCombo
        ? null
        : legacyPromotionProjection(promotions, (name) =>
            isAreaPriceGroup(name, areaCatalogs.rows),
          );
      const validAreas = new Set(areaRows.map((row) => String(row.id)));
      const appliesTo = current.appliesTouched
        ? current.appliesTo.filter((id) => validAreas.has(id))
        : undefined;
      const unit = nowIsCombo ? "set" : current.unit;
      const result = saveProduct(
        {
          type: current.type,
          sku,
          pluCode: pluCode || null,
          name: current.name.trim(),
          brand: current.brand,
          category: current.category,
          subCategory: current.subCategory,
          unit,
          saleUnit: nowIsCombo ? unit : current.saleUnit || unit,
          purchaseUnit: nowIsCombo ? unit : current.purchaseUnit || unit,
          cost: nowCost,
          price: nowPrice,
          additional: nowIsCombo ? 0 : toNumber(current.additional),
          promotion: legacyPromotion,
          promotions: nowIsCombo ? [] : promotions,
          appliesTo,
          alertQuantity:
            nowStocked && current.trackAlert
              ? toNumber(current.alertQuantity)
              : 0,
          quantity: !nowStocked
            ? 0
            : existing
              ? productStock(existing)
              : toNumber(current.openingStock),
          comboItems: nowIsCombo ? current.comboItems : [],
          image: current.image,
          gallery: current.gallery,
          customFields: current.showCustom ? current.customFields : [],
          details: current.details,
          invoiceDetails: current.invoiceDetails,
          suppliers: nowIsCombo
            ? []
            : current.suppliers.filter((row) => row.supplier),
        },
        existing,
      );
      notify(
        result === "price"
          ? t.priceSuccess
          : result === "added"
            ? t.addSuccess
            : t.editSuccess,
      );
      router.push("/inventory/products");
    } finally {
      setSaving(false);
    }
  }

  const withAdd = (control: ReactNode, kind: QuickAdd, label: Label) => (
    <div className="input-group">
      {control}
      <button
        type="button"
        className="addon"
        title={l(label)}
        aria-label={l(label)}
        onClick={() => setQuickAdd(kind)}
      >
        <Icon name="plus" size={15} />
      </button>
    </div>
  );

  const quick = quickAdd ? QUICK_ADD[quickAdd] : null;
  const quickDef = quick ? resources[quick.resource] : null;
  const title = existing
    ? l(["Edit Product", "កែមុខទំនិញ"])
    : l(["Add Product", "បន្ថែមមុខទំនិញ"]);
  const types: [ProductType, Label][] = [
    ["standard", ["Standard", "ស្តង់ដារ"]],
    ["service", ["Service", "សេវា"]],
    ["combo", ["Combo", "កញ្ចប់"]],
  ];
  const browse = (
    name: string,
    onPick: (files: FileList | null) => void,
    multiple = false,
  ) => (
    <div className="input-group file-browse">
      <input
        className="form-control"
        readOnly
        tabIndex={-1}
        aria-hidden="true"
        value={name}
      />
      <label className="btn btn-primary">
        <Icon name="folder" size={14} /> {l(["Browse ...", "ជ្រើសឯកសារ ..."])}
        <input
          type="file"
          accept="image/*"
          multiple={multiple}
          hidden
          onChange={(event) => {
            onPick(event.target.files);
            event.target.value = "";
          }}
        />
      </label>
    </div>
  );

  return (
    <form
      className="product-editor"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Box
        icon="plus"
        title={existing ? `${title}: ${existing.name}` : title}
        intro={t.formIntro}
      >
        <div className="product-editor-grid">
          {/* Left: the product's fields, one under the other */}
          <div className="product-editor-main">
            <Field label={l(["Product Type", "ប្រភេទទំនិញ"])} required>
              <NativeSelect
                className="form-control"
                required
                value={form.type}
                onChange={(event) =>
                  set({ type: event.target.value as ProductType })
                }
              >
                {types.map(([id, label]) => (
                  <option key={id} value={id}>
                    {l(label)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label={l(["Product Code", "កូដមុខទំនិញ"])}
              required
              hint={l([
                "You can scan your barcode into this box, or generate a code.",
                "អ្នកអាចស្កេនបារកូដចូលប្រអប់នេះ ឬបង្កើតកូដ។",
              ])}
            >
              <div className="input-group">
                <input
                  className="form-control"
                  required
                  value={form.sku}
                  onChange={(event) => set({ sku: event.target.value })}
                />
                <button
                  type="button"
                  className="addon"
                  title={l(["Generate code", "បង្កើតកូដ"])}
                  aria-label={l(["Generate code", "បង្កើតកូដ"])}
                  onClick={() =>
                    set({
                      sku: form.category
                        ? nextSku(form.category)
                        : String(
                            Math.floor(10_000_000 + Math.random() * 89_999_999),
                          ),
                    })
                  }
                >
                  <Icon name="refresh" size={15} />
                </button>
              </div>
            </Field>
            <Field
              label="PLU"
              hint={l([
                "Label scale number, digits only. The printed weight label carries it.",
                "លេខសម្រាប់ជញ្ជីង Label ជាលេខតែប៉ុណ្ណោះ។ Label ទម្ងន់ដែលបោះពុម្ពមានលេខនេះ។",
              ])}
            >
              <input
                className="form-control"
                inputMode="numeric"
                value={form.pluCode}
                onChange={(event) => set({ pluCode: event.target.value })}
              />
            </Field>
            <Field label={l(["Product Name", "ឈ្មោះមុខទំនិញ"])} required>
              <input
                className="form-control"
                required
                value={form.name}
                placeholder={t.namePlaceholder}
                onChange={(event) => set({ name: event.target.value })}
              />
            </Field>
            <Field label={l(["Brand", "ម៉ាក"])}>
              {withAdd(
                <NativeSelect
                  className="form-control"
                  value={form.brand}
                  onChange={(event) => set({ brand: event.target.value })}
                >
                  <option value="">{l(["Select Brand", "ជ្រើសម៉ាក"])}</option>
                  {brands.rows.map((row) => (
                    <option key={row.id} value={String(row.name)}>
                      {String(row.name)}
                    </option>
                  ))}
                </NativeSelect>,
                "brand",
                ["Add Brand", "បន្ថែមម៉ាក"],
              )}
            </Field>
            <Field label={l(["Category", "ប្រភេទ"])} required>
              {withAdd(
                <NativeSelect
                  className="form-control"
                  required
                  noSearch
                  value={form.category}
                  onChange={(event) =>
                    set({ category: event.target.value, subCategory: "" })
                  }
                >
                  <option value="">
                    {l(["Select Category", "ជ្រើសប្រភេទ"])}
                  </option>
                  {categories.rows
                    .filter((row) => !row.parent)
                    .map((row) => (
                      <option key={row.id} value={String(row.code)}>
                        {String(row.name)}
                      </option>
                    ))}
                </NativeSelect>,
                "category",
                ["Add Category", "បន្ថែមប្រភេទ"],
              )}
            </Field>
            <Field label={l(["Sub Category", "ប្រភេទរង"])}>
              <NativeSelect
                className="form-control"
                value={form.subCategory}
                disabled={!subCategories.length}
                onChange={(event) => set({ subCategory: event.target.value })}
              >
                <option value="">
                  {!form.category
                    ? l([
                        "Please select category to load",
                        "សូមជ្រើសប្រភេទជាមុន",
                      ])
                    : subCategories.length
                      ? l(["Select Sub Category", "ជ្រើសប្រភេទរង"])
                      : l(["No sub categories", "គ្មានប្រភេទរង"])}
                </option>
                {subCategories.map((row) => (
                  <option key={row.id} value={String(row.code)}>
                    {String(row.name)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label={l(["Apply to Organization", "ប្រើនៅក្នុងអង្គភាព"])}
              hint={
                !canAssign
                  ? l([
                      "Your group needs the Catalog Assign permission to change this.",
                      "ក្រុមរបស់អ្នកត្រូវការសិទ្ធិ ចាត់ចែងកាតាឡុក ដើម្បីប្តូរនេះ។",
                    ])
                  : l([
                      "Tick a Company, Unit or Area to add the product to every Area below it. Existing Area prices are kept; Areas that do not have this product yet use its base price.",
                      "ធីក ក្រុមហ៊ុន កម្រិត២ ឬ តំបន់ ដើម្បីបន្ថែមទំនិញទៅគ្រប់តំបន់ខាងក្រោម។ តម្លៃដែលមានលើតំបន់រក្សាដដែល។ តំបន់ដែលមិនទាន់មានទំនិញនេះនឹងប្រើតម្លៃមូលដ្ឋាន។",
                    ])
              }
            >
              <div
                className={`org-tree${canAssign ? "" : " is-disabled"}`}
                role="group"
                aria-label={l(["Apply to Organization", "ប្រើនៅក្នុងអង្គភាព"])}
              >
                {orgRows.length === 0 && (
                  <p className="no-data">
                    {l(["No organization yet.", "មិនទាន់មានអង្គភាព។"])}
                  </p>
                )}
                {orgRows.map((row) => {
                  const kind = kindOf(row);
                  const targets = areaIdsUnder(row, branchRows, areaRows);
                  const chosen = new Set(form.appliesTo);
                  const checked =
                    targets.length > 0 &&
                    targets.every((id) => chosen.has(id));
                  const partial =
                    !checked && targets.some((id) => chosen.has(id));
                  const selected = targets.filter((id) =>
                    chosen.has(id),
                  ).length;
                  const disabled = !canAssign || targets.length === 0;
                  return (
                    <label
                      key={String(row.id)}
                      className={`org-node org-${kind}`}
                      style={{
                        paddingLeft: 6 + depthOf(row, branchById) * 18,
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        ref={(element) => {
                          if (element) element.indeterminate = partial;
                        }}
                        onChange={() => toggleOrg(row)}
                      />
                      <span className="org-kind">
                        {l(ORG_KIND_LABEL[kind])}
                      </span>
                      <span className="org-name">
                        {rowText(row.name) || rowText(row.id)}
                      </span>
                      {targets.length > 0 && (
                        <small>
                          {selected}/{targets.length}{" "}
                          {l(["Areas", "តំបន់"])}
                        </small>
                      )}
                    </label>
                  );
                })}
              </div>
            </Field>

            {!isCombo && (
              <>
                <Field label={l(["Product Unit", "ឯកតាមុខទំនិញ"])} required>                  {withAdd(
                    <NativeSelect
                      className="form-control"
                      required
                      value={form.unit}
                      onChange={(event) =>
                        set({
                          unit: event.target.value,
                          saleUnit: "",
                          purchaseUnit: "",
                        })
                      }
                    >
                      <option value="">
                        {l(["Select Unit", "ជ្រើសឯកតា"])}
                      </option>
                      {units.rows
                        .filter((row) => !row.baseUnit)
                        .map((row) => (
                          <option key={row.id} value={String(row.code)}>
                            {String(row.code)} — {String(row.name)}
                          </option>
                        ))}
                    </NativeSelect>,
                    "unit",
                    ["Add Unit", "បន្ថែមឯកតា"],
                  )}
                </Field>
                {(["saleUnit", "purchaseUnit"] as const).map((key) => (
                  <Field
                    key={key}
                    label={
                      key === "saleUnit"
                        ? l(["Default Sale Unit", "ឯកតាលក់"])
                        : l(["Default Purchase Unit", "ឯកតាទិញ"])
                    }
                  >
                    <NativeSelect
                      className="form-control"
                      value={form[key]}
                      disabled={!form.unit}
                      onChange={(event) => set({ [key]: event.target.value })}
                    >
                      <option value="">
                        {form.unit ||
                          l(["Please select unit first", "សូមជ្រើសឯកតាជាមុន"])}
                      </option>
                      {unitOptions.map((row) => (
                        <option key={row.id} value={String(row.code)}>
                          {String(row.code)} — {String(row.name)}
                        </option>
                      ))}
                    </NativeSelect>
                  </Field>
                ))}
                {showCost && (
                  <Field label={l(["Product Cost", "ថ្លៃដើម"])}>
                    <MoneyInput
                      value={form.cost}
                      onChange={(value) => set({ cost: value })}
                    />
                  </Field>
                )}
              </>
            )}

            <Field
              label={l(["Product Price", "តម្លៃលក់"])}
              required
              hint={existing && price !== existing.price ? t.notice : undefined}
            >
              {existing && !can("products.price") ? (
                <div
                  className="readonly-value"
                  title={l([
                    "Your group cannot change prices (Group Permissions → Product Price).",
                    "ក្រុមរបស់អ្នកមិនអាចប្តូរតម្លៃបានទេ។",
                  ])}
                >
                  {formatMoney(price)}
                </div>
              ) : (
                <MoneyInput
                  value={form.price}
                  min={1}
                  required
                  onChange={(value) => set({ price: value })}
                />
              )}
            </Field>

            {!isCombo && (
              <>
                <Field label={l(["Product Additional", "ថ្លៃបន្ថែម"])}>
                  <MoneyInput
                    value={form.additional}
                    onChange={(value) => set({ additional: toNumber(value) })}
                  />
                </Field>
                <div className="promo-section">
                  <div className="product-side-title">
                    <span className="field-label">
                      {l(["Promotions", "ប្រូម៉ូសិន"])}
                    </span>
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      disabled={form.promotions.length >= 20}
                      onClick={addPromotion}
                    >
                      <Icon name="plusSmall" size={12} />{" "}
                      {l(["Add Promotion", "បន្ថែមប្រូម៉ូសិន"])}
                    </button>
                  </div>
                  {form.promotions.length === 0 && (
                    <small className="field-hint">
                      {l([
                        "No promotion. Add one to set a promotion price and where it applies.",
                        "គ្មានប្រូម៉ូសិន។ បន្ថែមមួយ ដើម្បីកំណត់តម្លៃប្រូម៉ូសិន និងកន្លែងប្រើ។",
                      ])}
                    </small>
                  )}
                  {form.promotions.map((promo, index) => (
                    <div key={index} className="promo-row">
                      <div className="promo-head">
                        <b>
                          {l([
                            `Promotion #${index + 1}`,
                            `ប្រូម៉ូសិន #${index + 1}`,
                          ])}
                        </b>
                        <button
                          type="button"
                          className="link-danger"
                          title={t.remove}
                          aria-label={t.remove}
                          onClick={() => removePromotion(index)}
                        >
                          ×
                        </button>
                      </div>
                      <div className="form-grid cols-2">
                        <Field
                          label={l([
                            "Promotion Price",
                            "តម្លៃប្រូម៉ូសិន",
                          ])}
                          required
                        >
                          <MoneyInput
                            value={promo.price}
                            min={1}
                            required
                            onChange={(value) =>
                              changePromotion(index, { price: value })
                            }
                          />
                        </Field>
                        <Field
                          label={l(["Applies to", "ប្រើនៅ"])}
                          required
                        >
                          <NativeSelect
                            className="form-control"
                            noSearch
                            value={promo.scope}
                            onChange={(event) =>
                              changePromotion(index, {
                                scope: event.target.value as PromotionScope,
                                areaId: "",
                                group: "",
                              })
                            }
                          >
                            <option value="all">
                              {l(["All Areas", "គ្រប់តំបន់"])}
                            </option>
                            <option value="area">
                              {l(["Specific Area", "តំបន់ជាក់លាក់"])}
                            </option>
                            <option value="group">
                              {l(["Price Group", "ក្រុមតម្លៃ"])}
                            </option>
                          </NativeSelect>
                        </Field>
                        {promo.scope === "area" && (
                          <Field
                            label={l(["Area", "តំបន់"])}
                            required
                          >
                            <NativeSelect
                              className="form-control"
                              required
                              noSearch
                              value={promo.areaId}
                              onChange={(event) =>
                                changePromotion(index, {
                                  areaId: event.target.value,
                                })
                              }
                            >
                              <option value="">
                                {l(["Select Area", "ជ្រើសតំបន់"])}
                              </option>
                              {promo.areaId &&
                                !areaRows.some(
                                  (row) =>
                                    String(row.id) === promo.areaId,
                                ) && (
                                  <option value={promo.areaId}>
                                    {l([
                                      "Area no longer exists",
                                      "តំបន់លែងមាន",
                                    ])}
                                  </option>
                                )}
                              {areaRows.map((row) => (
                                <option
                                  key={String(row.id)}
                                  value={String(row.id)}
                                >
                                  {rowText(row.name) || String(row.id)}
                                </option>
                              ))}
                            </NativeSelect>
                          </Field>
                        )}
                        {promo.scope === "group" && (
                          <Field
                            label={l(["Price Group", "ក្រុមតម្លៃ"])}
                            required
                          >
                            <NativeSelect
                              className="form-control"
                              required
                              noSearch
                              value={promo.group}
                              onChange={(event) =>
                                changePromotion(index, {
                                  group: event.target.value,
                                })
                              }
                            >
                              <option value="">
                                {l([
                                  "Select Price Group",
                                  "ជ្រើសក្រុមតម្លៃ",
                                ])}
                              </option>
                              {promo.group &&
                                !promoGroupOptions.includes(promo.group) && (
                                  <option value={promo.group}>
                                    {l([
                                      `${promo.group} (not in Settings)`,
                                      `${promo.group} (មិនមានក្នុង Settings)`,
                                    ])}
                                  </option>
                                )}
                              {promoGroupOptions.map((name) => (
                                <option key={name} value={name}>
                                  {name}
                                </option>
                              ))}
                            </NativeSelect>
                          </Field>
                        )}
                        <Field
                          label={l(["Start Date", "ថ្ងៃចាប់ផ្ដើម"])}
                          required
                        >
                          <input
                            className="form-control"
                            type="date"
                            required
                            value={promo.start}
                            onChange={(event) =>
                              changePromotion(index, {
                                start: event.target.value,
                              })
                            }
                          />
                        </Field>
                        <Field
                          label={l(["End Date", "ថ្ងៃបញ្ចប់"])}
                          required
                        >
                          <input
                            className="form-control"
                            type="date"
                            required
                            min={promo.start}
                            value={promo.end}
                            onChange={(event) =>
                              changePromotion(index, {
                                end: event.target.value,
                              })
                            }
                          />
                        </Field>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {stocked && (
              <>
                <div className="field">
                  <span className="field-label">
                    {l(["Alert Quantity", "បរិមាណព្រមាន"])}
                  </span>
                  <div className="input-group">
                    <input
                      className="form-control"
                      type="number"
                      min="0"
                      step="any"
                      disabled={!form.trackAlert}
                      aria-label={l(["Alert Quantity", "បរិមាណព្រមាន"])}
                      value={form.alertQuantity}
                      onChange={(event) =>
                        set({ alertQuantity: num(event.target.value) })
                      }
                    />
                    <label
                      className="addon addon-check"
                      title={l(["Track alert quantity", "តាមដានបរិមាណព្រមាន"])}
                    >
                      <input
                        type="checkbox"
                        aria-label={l([
                          "Track alert quantity",
                          "តាមដានបរិមាណព្រមាន",
                        ])}
                        checked={form.trackAlert}
                        onChange={() => set({ trackAlert: !form.trackAlert })}
                      />
                    </label>
                  </div>
                </div>
                {existing ? (
                  <Field label={l(["Current stock", "ស្តុកបច្ចុប្បន្ន"])}>
                    <div className="readonly-value">
                      {formatNumber(productStock(existing), 3)}{" "}
                      {productUnit(existing)}
                    </div>
                  </Field>
                ) : canOpenStock ? (
                  <Field
                    label={t.openingStock}
                    hint={l([
                      "Later changes go through Stock Management (receive, issue, adjustment).",
                      "ការផ្លាស់ប្ដូរក្រោយធ្វើតាម គ្រប់គ្រងស្តុក (ទទួល បញ្ចេញ កែតម្រូវ)។",
                    ])}
                  >
                    <input
                      className="form-control"
                      type="number"
                      min="0"
                      step="any"
                      value={form.openingStock}
                      onChange={(event) =>
                        set({ openingStock: num(event.target.value) })
                      }
                    />
                  </Field>
                ) : null}
              </>
            )}

            <div className="field">
              <span className="field-label">
                {l(["Product Image", "រូបភាពមុខទំនិញ"])}
              </span>
              {browse(form.image ? l(["1 image", "រូប 1"]) : "", (files) =>
                pickImage(files),
              )}
              <small className="field-hint">{t.fileHint}</small>
              {form.image && (
                <div className="gallery-grid">
                  <figure>
                    <img src={form.image} alt="" />
                    <button
                      type="button"
                      aria-label={t.remove}
                      onClick={() => {
                        singlePickSeq.current++;
                        set({ image: "" });
                      }}
                    >
                      ×
                    </button>
                  </figure>
                </div>
              )}
            </div>
            <div className="field">
              <span className="field-label">
                {l(["Product Gallery Images", "រូបភាពវិចិត្រសាល"])}
              </span>
              {browse(
                form.gallery.length
                  ? `${form.gallery.length} / ${MAX_GALLERY}`
                  : "",
                (files) => pickImage(files, true),
                true,
              )}
              {form.gallery.length > 0 && (
                <div className="gallery-grid">
                  {form.gallery.map((src, i) => (
                    <figure key={i}>
                      <img src={src} alt="" />
                      <button
                        type="button"
                        aria-label={t.remove}
                        onClick={() =>
                          set({
                            gallery: formRef.current.gallery.filter(
                              (_, index) => index !== i,
                            ),
                          })
                        }
                      >
                        ×
                      </button>
                    </figure>
                  ))}
                </div>
              )}
            </div>
            <label className="product-check">
              <input
                type="checkbox"
                checked={form.showCustom}
                onChange={() => set({ showCustom: !form.showCustom })}
              />
              {l(["Custom Fields", "វាលបន្ថែម"])}
            </label>
            {form.showCustom && (
              <div className="sub-fields form-grid cols-3">
                {form.customFields.map((value, i) => (
                  <Field
                    key={i}
                    label={`${l(["Custom Field", "វាលបន្ថែម"])} ${i + 1}`}
                  >
                    <input
                      className="form-control"
                      value={value}
                      onChange={(event) =>
                        set({
                          customFields: form.customFields.map((old, index) =>
                            index === i ? event.target.value : old,
                          ),
                        })
                      }
                    />
                  </Field>
                ))}
              </div>
            )}
          </div>

          {/* Right: where it comes from, or what the combo is made of */}
          <div className="product-editor-side">
            {isCombo ? (
              <>
                <div className="field">
                  <span className="field-label">
                    {l(["Add Product", "បន្ថែមមុខទំនិញ"])}{" "}
                    <small>
                      {l(["(Standard products only)", "(តែទំនិញស្តង់ដារ)"])}
                    </small>
                  </span>
                  <div className="autocomplete">
                    <input
                      className="form-control"
                      placeholder={l(["Add Item", "បន្ថែមទំនិញ"])}
                      aria-label={l(["Add Item", "បន្ថែមទំនិញ"])}
                      value={comboSearch}
                      onChange={(event) => setComboSearch(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          if (comboSearch && comboChoices[0])
                            addComboItem(comboChoices[0]);
                        }
                      }}
                    />
                    {comboSearch && (
                      <ul className="autocomplete-list">
                        {comboChoices.length ? (
                          comboChoices.slice(0, 8).map((product) => (
                            <li key={product.id}>
                              <button
                                type="button"
                                onClick={() => addComboItem(product)}
                              >
                                {product.sku} - {product.name}{" "}
                                <b>{formatMoney(product.price)}</b>
                              </button>
                            </li>
                          ))
                        ) : (
                          <li className="no-match">{t.noMatch}</li>
                        )}
                      </ul>
                    )}
                  </div>
                </div>
                <div className="field">
                  <span className="field-label">
                    {l(["Combo Products", "មុខទំនិញក្នុងកញ្ចប់"])}
                  </span>
                  <div className="table-responsive">
                    <table className="data-table compact">
                      <thead>
                        <tr>
                          <th>{t.productCodeName}</th>
                          <th>{t.quantity}</th>
                          <th>{t.unitPriceShort}</th>
                          <th className="icon-col">
                            <button
                              type="button"
                              className="th-button"
                              title={t.removeAll}
                              aria-label={t.removeAll}
                              onClick={() => set({ comboItems: [] })}
                            >
                              <Icon name="trash" size={14} />
                            </button>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {form.comboItems.map((item, i) => {
                          const product = products.find(
                            (row) => row.id === item.productId,
                          );
                          const change = (patch: Partial<ComboItem>) =>
                            set({
                              comboItems: form.comboItems.map((old, index) =>
                                index === i ? { ...old, ...patch } : old,
                              ),
                            });
                          return (
                            <tr key={item.productId}>
                              <td>
                                {product
                                  ? `${product.sku} - ${product.name}`
                                  : l([
                                      "Deleted product",
                                      "មុខទំនិញត្រូវបានលុប",
                                    ])}
                              </td>
                              <td className="cell-input">
                                <NumberInput
                                  min="0.001"
                                  step="any"
                                  aria-label={t.quantity}
                                  value={item.quantity}
                                  onChange={(next) =>
                                    change({ quantity: next })
                                  }
                                />
                              </td>
                              <td className="cell-input">
                                <NumberInput
                                  min="0"
                                  step="any"
                                  aria-label={t.unitPriceShort}
                                  value={toTyped(item.price)}
                                  onChange={(next) =>
                                    change({ price: fromTyped(next) })
                                  }
                                />
                              </td>
                              <td className="icon-col">
                                <button
                                  type="button"
                                  className="link-danger"
                                  aria-label={t.remove}
                                  onClick={() =>
                                    set({
                                      comboItems: form.comboItems.filter(
                                        (_, index) => index !== i,
                                      ),
                                    })
                                  }
                                >
                                  ×
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                        {form.comboItems.length === 0 && (
                          <tr>
                            <td colSpan={4} className="no-data">
                              {t.noItemsYet}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
                {form.comboItems.length > 0 && (
                  <div className="combo-total">
                    <span>
                      {t.total}: <b>{formatMoney(comboTotal)}</b>
                      {showCost && (
                        <>
                          {" · "}
                          {l(["Cost", "ថ្លៃដើម"])}:{" "}
                          <b>{formatMoney(comboCost)}</b>
                        </>
                      )}
                    </span>
                    {price !== comboTotal && (
                      <button
                        type="button"
                        className="btn btn-default btn-xs"
                        onClick={() => set({ price: comboTotal })}
                      >
                        {l(["Use as price", "ប្រើជាតម្លៃ"])}
                      </button>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="product-side-title">
                  <span className="field-label">
                    {l(["Supplier", "អ្នកផ្គត់ផ្គង់"])}
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    title={t.addVerb}
                    aria-label={t.addVerb}
                    disabled={form.suppliers.length >= 5}
                    onClick={() =>
                      set({ suppliers: [...form.suppliers, NO_SUPPLIER] })
                    }
                  >
                    <Icon name="plusSmall" size={12} />
                  </button>
                </div>
                {form.suppliers.map((row, i) => {
                  const change = (patch: Partial<ProductSupplier>) =>
                    set({
                      suppliers: form.suppliers.map((old, index) =>
                        index === i ? { ...old, ...patch } : old,
                      ),
                    });
                  return (
                    <div key={i} className="supplier-row">
                      <div className="input-group">
                        <NativeSelect
                          className="form-control"
                          aria-label={l(["Supplier", "អ្នកផ្គត់ផ្គង់"])}
                          value={row.supplier}
                          onChange={(event) =>
                            change({ supplier: event.target.value })
                          }
                        >
                          <option value="">{t.selectSupplier}</option>
                          {suppliers.rows.map((supplier) => (
                            <option
                              key={supplier.id}
                              value={String(supplier.name)}
                            >
                              {String(supplier.company || supplier.name)}
                            </option>
                          ))}
                        </NativeSelect>
                        {form.suppliers.length > 1 && (
                          <button
                            type="button"
                            className="addon"
                            aria-label={t.remove}
                            onClick={() =>
                              set({
                                suppliers: form.suppliers.filter(
                                  (_, index) => index !== i,
                                ),
                              })
                            }
                          >
                            <Icon name="x" size={13} />
                          </button>
                        )}
                      </div>
                      <div className="form-grid cols-2">
                        <input
                          className="form-control"
                          placeholder={l([
                            "Supplier Part Number",
                            "លេខផ្នែកអ្នកផ្គត់ផ្គង់",
                          ])}
                          aria-label={l([
                            "Supplier Part Number",
                            "លេខផ្នែកអ្នកផ្គត់ផ្គង់",
                          ])}
                          value={row.partNumber}
                          onChange={(event) =>
                            change({ partNumber: event.target.value })
                          }
                        />
                        <NumberInput
                          className="form-control"
                          min="0"
                          step="any"
                          placeholder={l([
                            `Supplier Price (${currencySymbol()})`,
                            `តម្លៃអ្នកផ្គត់ផ្គង់ (${currencySymbol()})`,
                          ])}
                          aria-label={l([
                            `Supplier Price (${currencySymbol()})`,
                            `តម្លៃអ្នកផ្គត់ផ្គង់ (${currencySymbol()})`,
                          ])}
                          value={row.price ? toTyped(row.price) : ""}
                          onChange={(next) =>
                            change({ price: fromTyped(next) })
                          }
                        />
                      </div>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        </div>

        {/* Full width under both columns */}
        <div className="product-editor-details">
          <Field label={l(["Product Details", "ព័ត៌មានលម្អិតមុខទំនិញ"])}>
            <textarea
              className="form-control"
              rows={4}
              value={form.details}
              onChange={(event) => set({ details: event.target.value })}
            />
          </Field>
          <Field
            label={l([
              "Product details for invoice",
              "ព័ត៌មានលម្អិតលើវិក្កយបត្រ",
            ])}
          >
            <textarea
              className="form-control"
              rows={4}
              value={form.invoiceDetails}
              onChange={(event) => set({ invoiceDetails: event.target.value })}
            />
          </Field>
          <div className="button-row">
            <button className="btn btn-primary" type="submit" disabled={saving}>
              {saving
                ? l(["Saving…", "កំពុងរក្សាទុក…"])
                : title}
            </button>
            <button
              className="btn btn-default"
              type="button"
              onClick={() => router.push("/inventory/products")}
            >
              {t.cancel}
            </button>
          </div>
        </div>
      </Box>

      {existing && <RecordHistory id={existing.id} />}

      {quickAdd && quick && quickDef?.fields && (
        <ResourceForm
          open
          title={`${t.addVerb} ${l(quickDef.noun)}`}
          fields={quickDef.fields}
          initial={initialValues(quickDef.fields, [])}
          submitLabel={`${t.addVerb} ${l(quickDef.noun)}`}
          onClose={() => setQuickAdd(null)}
          onSave={(values) => {
            const collection =
              quickAdd === "brand"
                ? brands
                : quickAdd === "category"
                  ? categories
                  : units;
            const value = String(collection.add(values)[quick.value] ?? "");
            if (quickAdd === "brand") set({ brand: value });
            if (quickAdd === "category")
              set({ category: value, subCategory: "" });
            if (quickAdd === "unit")
              set({ unit: value, saleUnit: "", purchaseUnit: "" });
            setQuickAdd(null);
            notify(t.added);
          }}
        />
      )}
    </form>
  );
}
