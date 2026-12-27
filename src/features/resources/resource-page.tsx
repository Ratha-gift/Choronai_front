"use client";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Box, type BoxAction } from "@/components/ui/box";
import { ActionMenu, IconActions } from "@/components/ui/action-menu";
import { confirmAction } from "@/components/ui/confirm";
import { DataTable, cellValue } from "@/components/ui/data-table";
import { Modal } from "@/components/ui/modal";
import { useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import { useLanguage } from "@/i18n";
import { downloadText, toCsv } from "@/lib/csv";
import { exportMoney, formatDate, moneyHeader } from "@/lib/format";
import { useStored } from "@/lib/store";
import { refreshWorkspace, usesLaravel } from "@/lib/sync";
import { notify } from "@/lib/toast";
import { ResourceForm, initialValues } from "./resource-form";
import { usePermissions } from "@/features/settings/permissions";
import { inScope, sellingBranches, depthOf } from "@/features/settings/branch-tree";
import type { FilterSource, ResourceDef } from "./types";

/** List page for one collection: table, add/edit modal, delete, export. */
export function ResourcePage({ def }: { def: ResourceDef }) {
  const { l, t } = useLanguage();
  const router = useRouter();
  const collection = useCollection(def.collection);
  const { add, update, remove } = collection;
  // Users without "See all branches" only get their own branch's records,
  // and a definition can hide rows of its own (filterRows).
  const { branch, branchNames, warehouseNames, may } = usePermissions();
  // Buttons follow Settings → Group Permissions (the same rules as the API).
  const mayAdd = may(def.id, "add");
  const mayDelete = may(def.id, "delete");
  const inBranch =
    def.branchOf && (branchNames !== null || warehouseNames !== null)
      ? collection.rows.filter((row) =>
          def.branchOf!(row).some(
            (name) =>
              inScope(branchNames, name) || inScope(warehouseNames, name),
          ),
        )
      : collection.rows;
  const filtered = def.filterRows ? inBranch.filter(def.filterRows) : inBranch;
  const rows = def.orderRows ? def.orderRows(filtered) : filtered;
  const [selected, setSelected] = useState<string[]>([]);
  const [editing, setEditing] = useState<Row | "new" | null>(null);
  const [addPreset, setAddPreset] = useState<Record<string, string | number> | null>(
    null,
  );
  const [viewing, setViewing] = useState<Row | null>(null);
  // WeERP: the ▼ button at the top right shows or hides the date filter.
  // Remembered per page in this browser (not shared with other devices).
  // Closed by default; "Show filter" opens it.
  const [filterOpen, setFilterOpen] = useStored(
    `choronai-filter-open-v2-${def.id}`,
    false,
  );
  const canEdit =
    (def.canEdit ?? (!!def.fields || !!def.editHref)) && may(def.id, "edit");
  const edit = (row: Row) =>
    def.editHref ? router.push(def.editHref(row)) : setEditing(row);
  const noun = l(def.noun);
  const baseColumns = useFilterColumns(def);
  const allBranches = useMemo(() => {
    const byId = new Map(collection.rows.map((row) => [String(row.id), row]));
    return baseColumns.map((column, index) =>
      def.indentOf && index === 0
        ? {
            ...column,
            indent: (row: Row) => depthOf(row, byId),
          }
        : column,
    );
  }, [baseColumns, def, collection.rows]);
  const columns = allBranches;

  async function deleteRows(targets: Row[]) {
    if (!targets.length) return;
    if (
      targets.some(
        (row) =>
          (def.canDelete && !def.canDelete(row)) ||
          (def.canManageRow && !def.canManageRow(row)),
      )
    ) {
      notify(
        l([
          "This record is still used by other records or has child records, so it cannot be deleted.",
          "កំណត់ត្រានេះនៅមានទិន្នន័យភ្ជាប់ ឬមានកូន ដូច្នេះមិនអាចលុបបានទេ។",
        ]),
        "error",
      );
      return;
    }
    const ok = await confirmAction(
      targets.length === 1
        ? t.confirmDeleteOne.replace("{item}", noun)
        : t.confirmDeleteMany.replace("{count}", String(targets.length)),
    );
    if (!ok) return;
    targets.forEach((row) => def.onDelete?.(row));
    remove(targets.map((row) => row.id));
    setSelected((old) =>
      old.filter((id) => !targets.some((row) => row.id === id)),
    );
    notify(t.deleted);
  }

  function exportCsv() {
    const header = def.columns.map((column) =>
      column.type === "money" ? moneyHeader(l(column.label)) : l(column.label),
    );
    const body = rows.map((row) =>
      def.columns.map((column) => {
        const value = cellValue(column, row);
        if (column.type === "money") return exportMoney(value);
        return column.type === "date" || column.type === "datetime"
          ? formatDate(value, column.type === "datetime")
          : value;
      }),
    );
    downloadText(`${def.collection}.csv`, toCsv([header, ...body]));
  }

  const actions: BoxAction[] = [
    ...(def.periodFilter
      ? [
          {
            icon: filterOpen
              ? ("chevronUp" as const)
              : ("chevronDown" as const),
            label: filterOpen
              ? l(["Hide filter", "លាក់តម្រង"])
              : l(["Show filter", "បង្ហាញតម្រង"]),
            onClick: () => setFilterOpen(!filterOpen),
            active: filterOpen,
          },
        ]
      : []),
    { icon: "fileExcel", label: t.exportCsv, onClick: exportCsv },
  ];
  if (!mayAdd) {
    // No "Add" button without the permission.
  } else if (def.addHref)
    actions.push({
      icon: "plus",
      label: `${t.addVerb} ${noun}`,
      onClick: () => router.push(def.addHref!),
    });
  else if (def.fields)
    actions.push({
      icon: "plus",
      label: `${t.addVerb} ${noun}`,
      onClick: () => {
        setAddPreset(null);
        setEditing("new");
      },
    });
  if (mayDelete)
    actions.push({
      icon: "trash",
      label: t.deleteSelected,
      onClick: () =>
        deleteRows(rows.filter((row) => selected.includes(row.id))),
      disabled: selected.length === 0,
    });

  const showDetails = (row: Row) =>
    !!def.details && (def.showDetails ? def.showDetails(row) : true);
  const rowActions = (row: Row) =>
    def.rowActions === "icons" ? (
      <IconActions
        items={[
          ...(showDetails(row)
            ? [
                {
                  icon: "eye" as const,
                  label: def.detailsLabel
                    ? typeof def.detailsLabel === "function"
                      ? def.detailsLabel(row, l)
                      : l(def.detailsLabel)
                    : t.details,
                  color: "info" as const,
                  onClick: () => setViewing(row),
                },
              ]
            : []),
          ...(canEdit && (def.canManageRow?.(row) ?? true)
            ? [
                {
                  icon: "edit" as const,
                  label: `${t.editVerb} ${noun}`,
                  color: "warning" as const,
                  onClick: () => edit(row),
                },
              ]
            : []),
          ...(mayDelete && (def.canManageRow?.(row) ?? true)
            ? [
                {
                  icon: "trash" as const,
                  label: `${t.delete} ${noun}`,
                  color: "danger" as const,
                  onClick: () => deleteRows([row]),
                },
              ]
            : []),
        ]}
      />
    ) : (
      <ActionMenu
        items={[
          ...(showDetails(row)
            ? [
                {
                  icon: "file" as const,
                  label: def.detailsLabel
                    ? typeof def.detailsLabel === "function"
                      ? def.detailsLabel(row, l)
                      : l(def.detailsLabel)
                    : `${noun} ${t.detailsSuffix}`,
                  onClick: () => setViewing(row),
                },
              ]
            : []),
          ...(def.menuItems?.(row, {
            navigate: (href) => router.push(href),
            l,
            branch,
            branchNames,
          }) ?? []),
          ...(canEdit && (def.canManageRow?.(row) ?? true)
            ? [
                {
                  icon: "edit" as const,
                  label: `${t.editVerb} ${noun}`,
                  onClick: () => edit(row),
                },
              ]
            : []),
          ...(mayDelete && (def.canManageRow?.(row) ?? true)
            ? [
                {
                  icon: "trash" as const,
                  label: `${t.delete} ${noun}`,
                  onClick: () => deleteRows([row]),
                  danger: true,
                },
              ]
            : []),
        ]}
      />
    );

  return (
    <>
      <Box
        icon={def.icon}
        title={
          branchNames && branchNames.length && def.branchOf
            ? l(def.title).replace(
                /\(.*\)$/,
                `(${branchNames.join(", ")})`,
              )
            : l(def.title)
        }
        intro={t.tableIntro}
        actions={actions}
      >
        <DataTable
          columns={columns}
          rowClassName={def.rowClassName}
          footerSummary={def.footerSummary}
          rows={rows}
          actions={rowActions}
          selected={selected}
          onSelectedChange={setSelected}
          initialSort={def.initialSort}
          headerGroups={def.headerGroups}
          onRowClick={
            // Any list with a details view opens it on a row click; a resource
            // with its own click handler (e.g. POS Sales → receipt) keeps it.
            def.onRowClick ??
            (def.details
              ? (row) => {
                  if (showDetails(row)) setViewing(row);
                }
              : undefined)
          }
          periodFilter={def.periodFilter}
          periodOpen={filterOpen}
        />
      </Box>
      {def.fields && editing && (
        <ResourceForm
          open
          key={editing === "new" ? "new" : editing.id}
          title={`${editing === "new" ? t.addVerb : t.editVerb} ${noun}`}
          fields={def.fields}
          columns={def.formColumns}
          initial={{
            ...initialValues(
              def.fields,
              // Every record (not only the shown ones), e.g. for the next code.
              collection.rows,
              editing === "new" ? undefined : editing,
            ),
            ...(editing === "new" && addPreset ? addPreset : {}),
          }}
          submitLabel={`${editing === "new" ? t.addVerb : t.editVerb} ${noun}`}
          recordId={editing === "new" ? undefined : String(editing.id)}
          record={editing === "new" ? undefined : editing}
          onClose={() => {
            setEditing(null);
            setAddPreset(null);
          }}
          onSave={async (input) => {
            const existing = editing === "new" ? undefined : editing;
            // Accounts are written through the users API: the password stays
            // out of the synced collections and the browser's saved outbox.
            if (def.remoteSave && usesLaravel()) {
              try {
                const problem = await def.remoteSave(input, existing);
                if (problem) return notify(l(problem), "error");
              } catch {
                return notify(
                  l([
                    "Could not reach the server. Check the connection and try again.",
                    "មិនអាចភ្ជាប់ទៅម៉ាស៊ីនមេបានទេ។ សូមពិនិត្យអ៊ីនធឺណិត ហើយព្យាយាមម្តងទៀត។",
                  ]),
                  "error",
                );
              }
              setEditing(null);
              notify(editing === "new" ? t.added : t.saved);
              void refreshWorkspace();
              return;
            }
            const prepared = def.prepare
              ? await def.prepare(input, existing)
              : { values: input };
            if ("error" in prepared) return notify(l(prepared.error), "error");
            const { values } = prepared;
            if (!existing) add(values);
            else update(existing.id, values);
            setEditing(null);
            notify(editing === "new" ? t.added : t.saved);
          }}
        />
      )}
      {def.details && viewing && (
        <Modal
          open
          size={def.detailsSize ?? "lg"}
          onClose={() => setViewing(null)}
          title={
            def.detailsTitle
              ? def.detailsTitle(viewing, l)
              : `${noun} ${t.detailsSuffix}`
          }
          headerExtra={
            <button
              className="btn btn-default btn-xs header-print"
              onClick={() => window.print()}
            >
              {t.print}
            </button>
          }
        >
          <div className="print-area">
            {def.details(viewing, {
              close: () => setViewing(null),
              openAdd: mayAdd
                ? (preset) => {
                    setViewing(null);
                    setAddPreset(preset ?? null);
                    setEditing("new");
                  }
                : undefined,
            })}
          </div>
        </Modal>
      )}
    </>
  );
}

/** Gives the `filterFrom` columns a select filter listing every branch / warehouse / user / customer. */
function useFilterColumns(def: ResourceDef) {
  const branches = useCollection("branches").rows;
  const warehouses = useCollection("warehouses").rows;
  const users = useCollection("users").rows;
  const customers = useCollection("customers").rows;
  const suppliers = useCollection("suppliers").rows;
  return useMemo(() => {
    if (!def.filterFrom) return def.columns;
    const names = (rows: Row[], field: string) =>
      rows.map((row) => String(row[field] ?? ""));
    const options: Record<FilterSource, string[]> = {
      branches: names(sellingBranches(branches), "name"),
      warehouses: names(warehouses, "name"),
      users: names(users, "username"),
      customers: names(customers, "name"),
      suppliers: names(suppliers, "name"),
    };
    return def.columns.map((column) => {
      const source = def.filterFrom?.[column.key];
      return source
        ? {
            ...column,
            filter: "select" as const,
            filterOptions: options[source],
          }
        : column;
    });
  }, [def, branches, warehouses, users, customers, suppliers]);
}
