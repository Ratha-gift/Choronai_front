"use client";
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { Box } from "@/components/ui/box";
import { StatTile } from "@/components/ui/charts";
import { StatusLabel } from "@/components/ui/status-label";
import { Tabs } from "@/components/ui/tabs";
import { usePermissions } from "@/features/settings/permissions";
import { useSession } from "@/lib/auth";
import { useCollection } from "@/data/collections";
import type { Transaction } from "@/data/types";
import { useLanguage, type Label } from "@/i18n";
import { formatDate, formatMoney, toNumber } from "@/lib/format";

type Tab = "sales" | "receives" | "customers" | "suppliers";

const LINKS: { href: string; label: Label; icon: IconName; color: string }[] = [
  {
    href: "/inventory/products",
    label: ["Products", "មុខទំនិញ"],
    icon: "barcode",
    color: "blue",
  },
  {
    href: "/sales/pos-sales",
    label: ["Sales", "ការលក់"],
    icon: "heart",
    color: "green",
  },
  {
    href: "/inventory/stock-receive",
    label: ["Stock Receive", "ទទួលស្តុក"],
    icon: "download",
    color: "red",
  },
  {
    href: "/transfers",
    label: ["Transfers", "ផ្ទេរស្តុក"],
    icon: "truck",
    color: "pink",
  },
  {
    href: "/people/customers",
    label: ["Customers", "អតិថិជន"],
    icon: "users",
    color: "gray",
  },
  {
    href: "/people/suppliers",
    label: ["Suppliers", "អ្នកផ្គត់ផ្គង់"],
    icon: "users",
    color: "gray",
  },
  {
    href: "/notifications",
    label: ["Notifications", "ការជូនដំណឹង"],
    icon: "chat",
    color: "cyan",
  },
  { href: "/pos", label: ["POS", "POS"], icon: "grid", color: "green" },
  {
    href: "/people/users",
    label: ["Users", "អ្នកប្រើប្រាស់"],
    icon: "users",
    color: "blue",
  },
];

const sum = (
  rows: Record<string, unknown>[],
  pick: (row: Record<string, unknown>) => unknown,
) => rows.reduce((total, row) => total + toNumber(pick(row)), 0);

const latest = <T extends { date: string }>(rows: T[]) =>
  [...rows].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);

export function DashboardView() {
  const { l, t } = useLanguage();
  const [tab, setTab] = useState<Tab>("sales");
  // Users without "See all branches" see only the shops in their scope.
  const { branchNames } = usePermissions();
  // The figures are shown for a date range (default: this month), like a sales
  // report; the tiles and the Latest Five tables all follow it.
  const pad = (value: number) => String(value).padStart(2, "0");
  const iso = (date: Date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const now = new Date();
  // The dashboard opens on today; wider ranges are one click away.
  const [from, setFrom] = useState(iso(now));
  const [to, setTo] = useState(iso(now));
  const setRange = (start: Date, end: Date) => {
    setFrom(iso(start));
    setTo(iso(end));
  };
  const fromMs = new Date(`${from}T00:00:00`).getTime();
  const toMs = new Date(`${to}T23:59:59.999`).getTime();
  const inRange = (row: Transaction) => {
    const stamp = new Date(row.date).getTime();
    return !Number.isNaN(stamp) && stamp >= fromMs && stamp <= toMs;
  };
  const inBranchScope = (rows: Transaction[]) =>
    branchNames === null
      ? rows
      : rows.filter(
          (row) =>
            branchNames.includes(String(row.branch ?? "")) ||
            branchNames.includes(String(row.toBranch ?? "")),
        );
  const inScope = (rows: Transaction[]) => inBranchScope(rows).filter(inRange);
  const sales = inScope(useCollection<Transaction>("sales").rows);
  const returns = inScope(useCollection<Transaction>("saleReturns").rows);
  const receives = inScope(useCollection<Transaction>("stockReceives").rows);
  const issues = inScope(useCollection<Transaction>("stockIssues").rows);
  const customers = useCollection("customers").rows;
  const suppliers = useCollection("suppliers").rows;

  const salesTotal = sum(sales, (row) => row.grandTotal);
  const paidTotal = sum(sales, (row) => row.paid);
  const returnedTotal = sum(returns, (row) => row.grandTotal);
  // Returned goods are not revenue: the sales and payment tiles show what
  // the shop kept after refunds, not the original grand total.
  const netSales = salesTotal - returnedTotal;
  const netPaid = paidTotal - returnedTotal;
  // Each part shows only with its permission (Settings → Group Permissions).
  const { can, canOpen } = usePermissions();
  const session = useSession();
  const allTiles: {
    label: Label;
    value: number;
    icon: IconName;
    color: string;
    need: string;
  }[] = [
    {
      label: ["Sales", "ការលក់"],
      value: netSales,
      icon: "cart",
      color: "blue",
      need: "sales.view",
    },
    {
      label: ["Balance Sales", "សមតុល្យលក់"],
      value: netSales - netPaid,
      icon: "dollar",
      color: "red",
      need: "sales.view",
    },
    {
      label: ["Payment Sales", "ការទូទាត់លក់"],
      value: netPaid,
      icon: "money",
      color: "cyan",
      need: "sales.view",
    },
    {
      label: ["Returned Sales", "ទំនិញលក់ត្រឡប់"],
      value: returnedTotal,
      icon: "undo",
      color: "yellow",
      need: "sales.view",
    },
    {
      label: ["Stock Received (cost)", "ស្តុកបានទទួល (ថ្លៃដើម)"],
      value: sum(receives, (row) => row.grandTotal),
      icon: "download",
      color: "green",
      need: "stock.view",
    },
    {
      label: ["Stock Issued (cost)", "ស្តុកបានបញ្ចេញ (ថ្លៃដើម)"],
      value: sum(issues, (row) => row.grandTotal),
      icon: "upload",
      color: "teal",
      need: "stock.view",
    },
  ];

  const tiles = allTiles.filter((tile) => can(tile.need));
  const links = LINKS.filter((link) => canOpen(link.href.slice(1)));
  const tabs = (
    [
      ["sales", l(["Sales", "ការលក់"]), "sales.view"],
      ["receives", l(["Stock Receive", "ទទួលស្តុក"]), "stock.view"],
      ["customers", l(["Customers", "អតិថិជន"]), "customers.view"],
      ["suppliers", l(["Suppliers", "អ្នកផ្គត់ផ្គង់"]), "suppliers.view"],
    ] as [Tab, string, string][]
  ).filter(([, , need]) => can(need));
  const shownTab = tabs.some(([id]) => id === tab) ? tab : tabs[0]?.[0];

  const table = (headers: Label[], rows: ReactNode[][]) => (
    <div className="table-responsive">
      <table className="data-table dashboard-latest">
        <thead>
          <tr>
            <th>#</th>
            {headers.map((header) => (
              <th key={header[0]}>{l(header)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, i) => (
            <tr key={i}>
              <td className="align-center">{i + 1}</td>
              {cells.map((cell, j) => (
                <td
                  key={j}
                  className={
                    typeof cell === "string" && /៛$/.test(cell)
                      ? "align-right"
                      : ""
                  }
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={headers.length + 1} className="no-data">
                {t.noData}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );

  const panels: Record<Tab, ReactNode> = {
    sales: table(
      [
        ["Date", "កាលបរិច្ឆេទ"],
        ["Reference No", "លេខយោង"],
        ["Customer", "អតិថិជន"],
        ["Grand Total", "សរុប"],
        ["Returned", "ត្រឡប់"],
        ["Paid", "បានបង់"],
        ["Discount", "បញ្ចុះតម្លៃ"],
        ["Balance", "នៅខ្វះ"],
        ["Payment Status", "ស្ថានភាពទូទាត់"],
      ],
      latest(sales).map((row) => [
        formatDate(row.date, true),
        row.reference,
        row.customer ?? "",
        formatMoney(row.grandTotal),
        formatMoney(row.returned),
        formatMoney(Math.max(0, row.paid - toNumber(row.returned))),
        formatMoney(row.discount),
        formatMoney(
          Math.max(0, row.grandTotal - row.paid - toNumber(row.returned)),
        ),
        <StatusLabel key="s" status={row.paymentStatus} />,
      ]),
    ),
    receives: table(
      [
        ["Date", "កាលបរិច្ឆេទ"],
        ["Reference No", "លេខយោង"],
        ["Warehouse", "ឃ្លាំង"],
        ["Total Cost", "ថ្លៃដើមសរុប"],
        ["Created by", "បង្កើតដោយ"],
      ],
      latest(receives).map((row) => [
        formatDate(row.date, true),
        row.reference,
        row.warehouse ?? "",
        formatMoney(row.grandTotal),
        row.createdBy,
      ]),
    ),
    customers: table(
      [
        ["Company", "ក្រុមហ៊ុន"],
        ["Name", "ឈ្មោះ"],
        ["Email", "អ៊ីមែល"],
        ["Phone", "ទូរស័ព្ទ"],
        ["Address", "អាសយដ្ឋាន"],
      ],
      customers
        .slice(0, 5)
        .map((row) =>
          [row.company, row.name, row.email, row.phone, row.address].map(
            (value) => String(value ?? ""),
          ),
        ),
    ),
    suppliers: table(
      [
        ["Company", "ក្រុមហ៊ុន"],
        ["Name", "ឈ្មោះ"],
        ["Email", "អ៊ីមែល"],
        ["Phone", "ទូរស័ព្ទ"],
        ["City", "ទីក្រុង"],
      ],
      suppliers
        .slice(0, 5)
        .map((row) =>
          [row.company, row.name, row.email, row.phone, row.city].map((value) =>
            String(value ?? ""),
          ),
        ),
    ),
  };

  if (!tiles.length && !links.length && !tabs.length)
    return (
      <Box icon="dashboard" title={l(["Welcome", "សូមស្វាគមន៍"])}>
        <p>
          {l([
            `Hello ${session?.name || session?.username || ""}. Your user group has no permissions yet. Ask the owner to give it some in Settings → Group Permissions.`,
            `សួស្តី ${session?.name || session?.username || ""}។ ក្រុមអ្នកប្រើរបស់អ្នក មិនទាន់មានសិទ្ធិណាមួយទេ។ សូមស្នើម្ចាស់ឱ្យផ្តល់សិទ្ធិក្នុង Settings → Group Permissions។`,
          ])}
        </p>
      </Box>
    );

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);
  const presets: { label: Label; from: Date; to: Date }[] = [
    { label: ["Today", "ថ្ងៃនេះ"], from: now, to: now },
    { label: ["This Month", "ខែនេះ"], from: monthStart, to: now },
    { label: ["Last Month", "ខែមុន"], from: lastMonthStart, to: lastMonthEnd },
    {
      label: ["All", "ទាំងអស់"],
      from: new Date(2000, 0, 1),
      to: new Date(now.getFullYear() + 1, 11, 31),
    },
  ];

  return (
    <>
      <div className="dashboard-filter">
        <label>
          <span>{l(["From", "ពី"])}</span>
          <input
            type="date"
            className="form-control"
            value={from}
            max={to}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label>
          <span>{l(["To", "ដល់"])}</span>
          <input
            type="date"
            className="form-control"
            value={to}
            min={from}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
        <div className="dashboard-filter-presets">
          {presets.map((preset) => {
            const active = from === iso(preset.from) && to === iso(preset.to);
            return (
              <button
                key={preset.label[0]}
                type="button"
                className={`btn${active ? " btn-primary" : ""}`}
                aria-pressed={active}
                onClick={() => setRange(preset.from, preset.to)}
              >
                {l(preset.label)}
              </button>
            );
          })}
        </div>
      </div>
      <div className="tiles">
        {tiles.map((tile) => (
          <StatTile
            key={tile.label[0]}
            color={tile.color}
            value={formatMoney(tile.value)}
            label={l(tile.label)}
            icon={<Icon name={tile.icon} size={64} />}
          />
        ))}
      </div>
      {links.length > 0 && (
        <Box icon="grid" title={l(["Quick Links", "តំណរហ័ស"])}>
          <div className="quick-links">
            {links.map((link) => (
              <Link
                key={link.label[0]}
                href={link.href}
                className={`quick-link ${link.color}`}
              >
                <Icon name={link.icon} size={22} />
                <span>{l(link.label)}</span>
              </Link>
            ))}
          </div>
        </Box>
      )}
      {shownTab && (
        <Box icon="table" title={l(["Latest Five", "ប្រាំចុងក្រោយ"])}>
          <Tabs<Tab>
            value={shownTab}
            onChange={setTab}
            tabs={tabs.map(([id, label]) => [id, label])}
          >
            {panels[shownTab]}
          </Tabs>
        </Box>
      )}
    </>
  );
}
