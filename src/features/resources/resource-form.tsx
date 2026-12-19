"use client";
import { RecordHistory } from "@/components/layout/audit-log";
import { useEffect, useRef, useState } from "react";
import { prepareImage } from "@/lib/image";
import { uploadImage, uploadOrKeep } from "@/lib/upload";
import { notify } from "@/lib/toast";
import { Field, FormGrid, PasswordInput } from "@/components/ui/fields";
import { Modal } from "@/components/ui/modal";
import { Select, type SelectOption } from "@/components/ui/select";
import { useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import { useLanguage } from "@/i18n";
import { currencySymbol, fromTyped, toTyped } from "@/lib/format";
import type { FieldDef } from "./types";

type Values = Record<string, string | number>;

/** Animated select for a FieldDef: static options plus collection values. */
function FieldSelect({
  field,
  value,
  values,
  onChange,
}: {
  field: FieldDef;
  value: string | number;
  values: Values;
  onChange: (value: string) => void;
}) {
  const { l, t } = useLanguage();
  // Always call the hook; the result is ignored for static-only fields.
  const { rows } = useCollection(field.collection?.name ?? "units");
  const offered = field.collection?.filter
    ? rows.filter((row) => field.collection!.filter!(row, values))
    : rows;
  const fromCollection = field.collection
    ? [
        ...new Map(
          offered
            .map((row): [string, SelectOption] | null => {
              const value = String(row[field.collection!.field] ?? "");
              const label = String(
                row[field.collection!.labelField ?? field.collection!.field] ??
                  value,
              );
              return value
                ? [
                    value,
                    {
                      value,
                      label: field.collection!.plainLabel
                        ? label
                        : label === value
                          ? value
                          : `${label} — ${value}`,
                      text: `${label} ${value}`,
                    } satisfies SelectOption,
                  ]
                : null;
            })
            .filter(
              (
                option,
              ): option is [string, SelectOption] => option !== null,
            ),
        ).values(),
      ]
    : [];
  const options: SelectOption[] = [
    ...(field.required
      ? []
      : [
          {
            value: "",
            label: field.emptyLabel ? l(field.emptyLabel) : t.select,
          },
        ]),
    ...(field.options ?? []).map(([option, label]) => ({
      value: option,
      label: l(label),
    })),
    // A value offered both ways (e.g. the built-in "VIP" and a VIP customer
    // group) is listed once.
    ...fromCollection.filter(
      (option) =>
        !(field.options ?? []).some(([value]) => value === option.value),
    ),
  ];
  return (
    <Select
      value={String(value ?? "")}
      options={options}
      onChange={onChange}
      required={field.required}
      ariaLabel={l(field.label)}
      placeholder={t.select}
      searchPlaceholder={`${t.searchLabel}…`}
    />
  );
}

export function initialValues(fields: FieldDef[], rows: Row[], record?: Row) {
  return Object.fromEntries(
    fields.map((field) => {
      const saved = record?.[field.key];
      if (saved !== undefined && saved !== null)
        return [field.key, saved as string | number];
      const value =
        typeof field.default === "function"
          ? field.default(rows)
          : (field.default ?? "");
      return [field.key, value];
    }),
  ) as Values;
}

/**
 * Amount typed in the display currency, stored in riel. A text box (not
 * type="number") so "3." survives until the next digit; the browser clears
 * an unfinished number input and the decimal point would be lost.
 */
function MoneyInput({
  value,
  required,
  onChange,
}: {
  value: string | number;
  required?: boolean;
  onChange: (value: number) => void;
}) {
  const display = value === "" ? "" : String(toTyped(value));
  const [text, setText] = useState(display);
  const [last, setLast] = useState(value);
  // Follow a value changed from outside (e.g. the form reopened); our own
  // keystrokes set `last`, so "3." is not rewritten to "3".
  if (value !== last) {
    setLast(value);
    setText(display);
  }
  return (
    <input
      className="form-control"
      type="text"
      inputMode="decimal"
      required={required}
      value={text}
      onChange={(event) => {
        const raw = event.target.value.replace(",", ".");
        if (!/^\d*\.?\d*$/.test(raw)) return;
        setText(raw);
        const next = fromTyped(raw === "" || raw === "." ? 0 : Number(raw));
        setLast(next);
        onChange(next);
      }}
      onBlur={() => setText(value === "" ? "" : String(toTyped(value)))}
    />
  );
}

/** Picks an image, uploads it and keeps its address; shows it, can clear it. */
function FieldImage({
  field,
  value,
  onChange,
}: {
  field: FieldDef;
  value: string | number;
  onChange: (value: string) => void;
}) {
  const { l } = useLanguage();
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState("");
  const previewRef = useRef("");
  useEffect(
    () => () => {
      if (previewRef.current) URL.revokeObjectURL(previewRef.current);
    },
    [],
  );
  const src = preview || String(value ?? "");
  return (
    <div className="field-image">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {src && <img src={src} alt="" />}
      <input
        type="file"
        accept="image/*"
        className="form-control"
        disabled={busy}
        aria-label={l(field.label)}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          event.target.value = "";
          setBusy(true);
          try {
            const folder = field.imageFolder ?? "business-images";
            if (folder === "products") {
              const blob = await prepareImage(file);
              const local = URL.createObjectURL(blob);
              previewRef.current = local;
              setPreview(local);
              try {
                const { url, uploaded } = await uploadOrKeep(blob, folder);
                if (!uploaded)
                  notify(
                    l([
                      "Could not upload to the server; the image is kept on this computer for now.",
                      "មិនអាចផ្ទុករូបភាពទៅម៉ាស៊ីនមេបានទេ រូបភាពរក្សាទុកក្នុងកុំព្យូទ័រនេះសិន។",
                    ]),
                    "error",
                  );
                onChange(url);
              } finally {
                URL.revokeObjectURL(local);
                previewRef.current = "";
                setPreview("");
              }
            } else {
              onChange(await uploadImage(file, folder));
            }
          } catch (error) {
            notify(
              error instanceof Error && error.message !== "Not an image"
                ? error.message
                : l(["That file is not an image", "ឯកសារនោះមិនមែនជារូបភាពទេ"]),
              "error",
            );
          } finally {
            setBusy(false);
          }
        }}
      />
      {busy && (
        <span className="form-field-static">
          {l(["Uploading image…", "កំពុងបញ្ចូលរូបភាព…"])}
        </span>
      )}
      {src && (
        <button
          type="button"
          className="btn btn-default"
          disabled={busy}
          onClick={() => onChange("")}
        >
          {l(["Remove", "ដកចេញ"])}
        </button>
      )}
    </div>
  );
}

/** Renders one FieldDef as a labelled control. */
export function FieldControl({
  field,
  value,
  values = {},
  record,
  onChange,
}: {
  field: FieldDef;
  value: string | number;
  values?: Values;
  record?: Row;
  onChange: (value: string | number) => void;
}) {
  const { l } = useLanguage();
  const common = {
    required: field.required,
    value: value ?? "",
    className: "form-control",
  };
  const label = l(field.label);
  const readOnly =
    typeof field.readOnly === "function"
      ? field.readOnly(values, record)
      : Boolean(field.readOnly);
  const shown = field.display ? field.display(values, record) : value;
  const badge =
    typeof field.badge === "function" ? field.badge(values, record) : field.badge;
  const badgeText = badge ? l(badge) : "";
  const hint =
    typeof field.hint === "function" ? field.hint(values, record) : field.hint;
  return (
    <Field
      label={field.type === "money" ? `${label} (${currencySymbol()})` : label}
      required={field.required}
      full={field.full}
      hint={hint ? l(hint) : undefined}
    >
      {readOnly ? (
        <div className="form-field-static" aria-readonly="true">
          <span>{shown === undefined || shown === null || shown === "" ? "—" : shown}</span>
          {badgeText && <span className="label label-info">{badgeText}</span>}
        </div>
      ) : field.type === "select" ? (
        <FieldSelect
          field={field}
          value={value}
          values={values}
          onChange={onChange}
        />
      ) : field.type === "image" ? (
        <FieldImage field={field} value={value} onChange={onChange} />
      ) : field.type === "password" ? (
        <PasswordInput
          required={field.required}
          value={String(value ?? "")}
          onChange={onChange}
          showLabel={l(["Show password", "បង្ហាញពាក្យសម្ងាត់"])}
          hideLabel={l(["Hide password", "លាក់ពាក្យសម្ងាត់"])}
        />
      ) : field.type === "textarea" ? (
        <textarea
          {...common}
          rows={3}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : field.type === "money" ? (
        <MoneyInput
          value={value}
          required={field.required}
          onChange={onChange}
        />
      ) : (
        <input
          {...common}
          type={field.type ?? "text"}
          step={field.type === "number" ? "any" : undefined}
          onChange={(event) =>
            onChange(
              field.type === "number"
                ? event.target.value === ""
                  ? ""
                  : Number(event.target.value)
                : event.target.value,
            )
          }
        />
      )}
    </Field>
  );
}

export function ResourceForm({
  open,
  title,
  fields,
  columns = 2,
  initial,
  onClose,
  onSave,
  submitLabel,
  recordId,
  record,
}: {
  open: boolean;
  title: string;
  fields: FieldDef[];
  columns?: 1 | 2 | 3;
  initial: Values;
  onClose: () => void;
  onSave: (values: Values) => void | Promise<void>;
  submitLabel: string;
  /** When editing: shows the record's change log under the form. */
  recordId?: string;
  /** When editing: the record, for fields whose visibility depends on it. */
  record?: Row;
}) {
  const { t } = useLanguage();
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);
  const visibleFields = fields.filter(
    (field) => !field.showIf || field.showIf(values, record),
  );
  const submit = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await onSave(values);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      intro={t.formIntro}
      onSubmit={() => void submit()}
      size={columns === 3 ? "lg" : "md"}
      footer={
        <button className="btn btn-primary" type="submit" disabled={saving}>
          {submitLabel}
        </button>
      }
    >
      <FormGrid columns={columns}>
        {visibleFields.map((field) => (
          <FieldControl
            key={field.key}
            field={field}
            value={values[field.key]}
            values={values}
            record={record}
            onChange={(value) =>
              setValues((old) => ({ ...old, [field.key]: value }))
            }
          />
        ))}
      </FormGrid>
      {recordId && <RecordHistory id={recordId} />}
    </Modal>
  );
}
