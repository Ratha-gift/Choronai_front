import type { ImageFolder } from "@/lib/upload";
import type { ReactNode } from "react";
import type { IconName } from "@/components/icons";
import type { Column, HeaderGroup } from "@/components/ui/data-table";
import type { MenuItem } from "@/components/ui/action-menu";
import type { CollectionName } from "@/data/collections";
import type { Row } from "@/data/types";
import type { Label } from "@/i18n";

export type FieldDef = {
  key: string;
  label: Label;
  type?:
    | "text"
    | "number"
    | "email"
    | "tel"
    | "date"
    | "datetime-local"
    | "select"
    | "textarea"
    | "password"
    | "image"
    /** Stored in riel, typed in the display currency. */
    | "money";
  /** type "image": the folder it is uploaded to. */
  imageFolder?: ImageFolder;
  required?: boolean;
  /** Label of the empty choice of a select that is not required (default "Select..."). */
  emptyLabel?: Label;
  options?: [string, Label][];
  /** Offer the values of another collection's field as options. */
  collection?: {
    name: CollectionName;
    field: string;
    labelField?: string;
    /** Offer only the rows this passes; `values` are the form's current values. */
    filter?: (row: Row, values: Record<string, string | number>) => boolean;
  };
  default?: string | number | ((rows: Row[]) => string | number);
  full?: boolean;
};

/** Settings lists a column filter can offer as choices (see ResourcePage). */
export type FilterSource = "branches" | "warehouses" | "users" | "customers"
  | "suppliers";

export type ResourceDef = {
  id: string;
  collection: CollectionName;
  filterRows?: (row: Row) => boolean;
  title: Label;
  /** Singular noun for "Add …" / "Edit …" titles. */
  noun: Label;
  icon: IconName;
  columns: Column<Row>[];
  /**
   * Columns filtered with a searchable select whose choices are every
   * branch / warehouse / user / customer, not only the ones in the current rows.
   */
  filterFrom?: Record<string, FilterSource>;
  /**
   * Branch or warehouse names a record belongs to. Users without "See all
   * branches" only see records of their own branch (or its warehouse).
   */
  branchOf?: (row: Row) => unknown[];
  /** Highlight rows based on their current state. */
  rowClassName?: (row: Row) => string;
  /** Extra count/summary shown in the list footer, from the filtered rows. */
  footerSummary?: (rows: Row[]) => ReactNode;
  /** Fields of the add/edit modal. Omit for read-only lists. */
  fields?: FieldDef[];
  /** Open a full page instead of the modal to add records. */
  addHref?: string;
  /** Open a full page instead of the modal to edit a record. */
  editHref?: (row: Row) => string;
  rowActions?: "menu" | "icons";
  /** Text of the details row action; defaults to "Details". */
  detailsLabel?: Label;
  /** Title of the details modal; defaults to "<noun> details". */
  detailsTitle?: (row: Row, l: (label: Label) => string) => ReactNode;
  /** Body of the "details" modal; `close` closes it (e.g. after saving). */
  details?: (row: Row, controls: { close: () => void }) => ReactNode;
  /** Extra items for the Actions menu. */
  menuItems?: (
    row: Row,
    context: {
      navigate: (href: string) => void;
      l: (label: Label) => string;
      /** The user's own branch, or null when they see all branches. */
      branch: string | null;
    },
  ) => MenuItem[];
  initialSort?: { key: string; desc?: boolean };
  /** Branch + Start/End Date bar above the table (POS Sales, like WeERP). */
  periodFilter?: {
    branchKey?: string;
    dateKey: string;
    alwaysShow?: (record: Record<string, unknown>) => boolean;
  };
  headerGroups?: HeaderGroup[];
  formColumns?: 1 | 2 | 3;
  canEdit?: boolean;
  canDelete?: (row: Row) => boolean;
  /** Clicking a row (not its checkbox or buttons) opens it. */
  onRowClick?: (row: Row) => void;
  /** Per row: false hides Edit and Delete (e.g. users with more rights). */
  canManageRow?: (row: Row) => boolean;
  /** Called after a record is deleted (e.g. to reverse stock). */
  onDelete?: (row: Row) => void;
  /**
   * Adjusts form values before saving (e.g. hashing a password). Return
   * `{ error }` with a message to keep the form open.
   */
  prepare?: (
    values: Record<string, unknown>,
    existing?: Row,
  ) =>
    | { values: Record<string, unknown> }
    | { error: Label }
    | Promise<{ values: Record<string, unknown> } | { error: Label }>;
  /**
   * Laravel mode only: save through a dedicated API endpoint instead of the
   * synced collections (e.g. a password that must never be stored locally).
   * Return a message to show and keep the form open.
   */
  remoteSave?: (
    input: Record<string, unknown>,
    existing?: Row,
  ) => Promise<Label | void>;
};
