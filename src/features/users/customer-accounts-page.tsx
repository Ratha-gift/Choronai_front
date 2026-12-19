"use client";
import { useState } from "react";
import type { Column } from "@/components/ui/data-table";
import { StatusLabel } from "@/components/ui/status-label";
import { Modal } from "@/components/ui/modal";
import { useCollection } from "@/data/collections";
import type { Row } from "@/data/types";
import { resources } from "@/features/resources";
import { ResourcePage } from "@/features/resources/resource-page";
import { usePermissions } from "@/features/settings/permissions";
import { useLanguage } from "@/i18n";
import { formatMoney, formatNumber } from "@/lib/format";
import { notify } from "@/lib/toast";

const NOT_MEMBER: [string, string] = [
  "Not a points member",
  "មិនមែនសមាជិកសន្សំពិន្ទុ",
];

/** People → Mobile Accounts: customer logins for the Choronai app. */
export function CustomerAccountsPage() {
  const { l } = useLanguage();
  const { can } = usePermissions();
  const customers = useCollection("customers");
  const cards = useCollection("memberCards").rows;
  const base = resources["people/customers"];
  const canManage = can("customers.edit");
  const [account, setAccount] = useState<Row | null>(null);
  const [password, setPassword] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState("");

  // A customer is a points member when a Member Cards row points at them.
  const cardOf = (row: Row) =>
    cards.find((card) => String(card.customerId) === String(row.id));
  // Older rows (demo mode) have no mobileHasPassword flag; a hash would not
  // be sent to the browser, so a saved mobileEnabled alone means an account.
  const hasPassword = (row: Row) =>
    !!row.mobileHasPassword || !!row.mobileEnabled;

  const openAccount = (row: Row) => {
    setAccount(row);
    setPassword("");
    setEnabled(hasPassword(row) ? !!row.mobileEnabled : true);
    setError("");
  };

  const saveAccount = () => {
    if (!account) return;
    const text = password.trim();
    if (!text && !hasPassword(account)) {
      setError(
        l([
          "Enter a password for this account.",
          "សូមបញ្ចូលពាក្យសម្ងាត់សម្រាប់គណនីនេះ។",
        ]),
      );
      return;
    }
    if (text && text.length < 6) {
      setError(
        l([
          "Password must be at least 6 characters.",
          "ពាក្យសម្ងាត់ត្រូវមានយ៉ាងហោចណាស់ 6 តួ។",
        ]),
      );
      return;
    }
    customers.update(account.id, {
      ...(text ? { mobilePassword: text, mobileHasPassword: true } : {}),
      mobileEnabled: enabled,
    });
    setAccount(null);
    notify(
      text
        ? l(["Password saved", "បានរក្សាទុកពាក្យសម្ងាត់"])
        : l(["Account updated", "បានធ្វើបច្ចុប្បន្នភាពគណនី"]),
    );
  };

  const toggleAccount = (row: Row) => {
    if (!hasPassword(row)) {
      notify(
        l([
          "Set a password before enabling the account.",
          "សូមកំណត់ពាក្យសម្ងាត់មុននឹងបើកគណនី។",
        ]),
        "error",
      );
      return;
    }
    customers.update(row.id, { mobileEnabled: !row.mobileEnabled });
  };

  const columns: Column<Row>[] = [
    { key: "name", label: ["Customer", "អតិថិជន"] },
    { key: "phone", label: ["Phone Number", "លេខទូរស័ព្ទ"] },
    {
      key: "account",
      label: ["App Account", "គណនីកម្មវិធី"],
      value: (row) =>
        !hasPassword(row)
          ? l(["Not set up", "មិនទាន់បង្កើត"])
          : row.mobileEnabled
            ? l(["Active", "សកម្ម"])
            : l(["Disabled", "អសកម្ម"]),
      render: (row) => (
        <StatusLabel
          status={
            !hasPassword(row)
              ? "pending"
              : row.mobileEnabled
                ? "active"
                : "inactive"
          }
        />
      ),
    },
    {
      key: "membership",
      label: ["Member Card", "កាតសមាជិក"],
      value: (row) => cardOf(row)?.cardNo ?? l(NOT_MEMBER),
    },
    {
      key: "points",
      label: ["Award Points", "ពិន្ទុរង្វាន់"],
      value: (row) =>
        cardOf(row) ? Number(row.awardPoints ?? 0) : l(NOT_MEMBER),
      render: (row) =>
        cardOf(row) ? (
          formatNumber(Number(row.awardPoints ?? 0), 0)
        ) : (
          <span className="field-hint">{l(NOT_MEMBER)}</span>
        ),
    },
  ];

  return (
    <>
      <ResourcePage
        def={{
          ...base,
          id: "people/customer-accounts",
          title: ["Mobile Accounts", "គណនីកម្មវិធីទូរស័ព្ទ"],
          noun: ["Account", "គណនី"],
          columns,
          fields: undefined,
          detailsLabel: ["Account details", "ព័ត៌មានគណនី"],
          detailsTitle: (row, t) =>
            `${t(["Mobile account", "គណនីកម្មវិធី"])} · ${String(row.name)}`,
          details: (row) => {
            const card = cardOf(row);
            return (
              <div className="form-grid cols-2">
                <div className="field">
                  <span className="field-label">
                    {l(["Customer", "អតិថិជន"])}
                  </span>
                  <span>{String(row.name ?? "")}</span>
                </div>
                <div className="field">
                  <span className="field-label">
                    {l(["Phone Number", "លេខទូរស័ព្ទ"])}
                  </span>
                  <span>{String(row.phone ?? "—")}</span>
                </div>
                <div className="field">
                  <span className="field-label">
                    {l(["App Account", "គណនីកម្មវិធី"])}
                  </span>
                  <StatusLabel
                    status={
                      !hasPassword(row)
                        ? "pending"
                        : row.mobileEnabled
                          ? "active"
                          : "inactive"
                    }
                  />
                </div>
                <div className="field">
                  <span className="field-label">
                    {l(["Member Card", "កាតសមាជិក"])}
                  </span>
                  <span>{card ? String(card.cardNo) : l(NOT_MEMBER)}</span>
                </div>
                <div className="field">
                  <span className="field-label">
                    {l(["Award Points", "ពិន្ទុរង្វាន់"])}
                  </span>
                  <span>
                    {card
                      ? String(Number(row.awardPoints ?? 0))
                      : l(NOT_MEMBER)}
                  </span>
                </div>
                <div className="field">
                  <span className="field-label">
                    {l(["Total Spent", "ចំណាយសរុប"])}
                  </span>
                  <span>{card ? formatMoney(card.spent) : l(NOT_MEMBER)}</span>
                </div>
              </div>
            );
          },
          menuItems: (row) => {
            if (!canManage) return [];
            const items = [
              {
                icon: "key" as const,
                label: hasPassword(row)
                  ? l(["Reset password", "កំណត់ពាក្យសម្ងាត់ឡើងវិញ"])
                  : l(["Set password", "កំណត់ពាក្យសម្ងាត់"]),
                onClick: () => openAccount(row),
              },
              ...(hasPassword(row)
                ? [
                    {
                      icon: row.mobileEnabled
                        ? ("lock" as const)
                        : ("check" as const),
                      label: row.mobileEnabled
                        ? l(["Disable sign-in", "បិទការចូល"])
                        : l(["Enable sign-in", "បើកការចូល"]),
                      onClick: () => toggleAccount(row),
                    },
                  ]
                : []),
            ];
            return items;
          },
        }}
      />
      {account && (
        <Modal
          open
          title={
            hasPassword(account)
              ? l(["Reset app password", "កំណត់ពាក្យសម្ងាត់កម្មវិធីឡើងវិញ"])
              : l(["Set app password", "កំណត់ពាក្យសម្ងាត់កម្មវិធី"])
          }
          intro={`${String(account.name)} · ${String(account.phone ?? "")}`}
          onClose={() => setAccount(null)}
          onSubmit={saveAccount}
          size="sm"
          footer={
            <>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setAccount(null)}
              >
                {l(["Cancel", "បោះបង់"])}
              </button>
              <button type="submit" className="btn btn-primary">
                {l(["Save", "រក្សាទុក"])}
              </button>
            </>
          }
        >
          <label className="field">
            <span className="field-label">
              {l(["Password", "ពាក្យសម្ងាត់"])}
            </span>
            <input
              className="form-control"
              type="password"
              autoComplete="new-password"
              value={password}
              placeholder={
                hasPassword(account)
                  ? l(["Leave blank to keep", "ទុកទទេដើម្បីរក្សាដដែល"])
                  : ""
              }
              onChange={(event) => {
                setPassword(event.target.value);
                setError("");
              }}
            />
          </label>
          <label className="checkbox-inline">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            {l(["Allow signing in to the app", "អនុញ្ញាតចូលកម្មវិធី"])}
          </label>
          {error ? <p className="field-hint">{error}</p> : null}
        </Modal>
      )}
    </>
  );
}
