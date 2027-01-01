"use client";
import { Fragment, type ReactNode } from "react";
import { useHydrated } from "@/lib/store";
import { PlannedModule } from "@/components/layout/planned-module";
import { resolvePath } from "@/config/modules";
import { DashboardView } from "./dashboard/components/dashboard-view";
import { ProductFormPage } from "./products/components/product-form-page";
import { ImportProductsPage } from "./products/components/import-products";
import { ProductsView } from "./products/components/products-view";
import {
  BestSellers,
  CategoryChart,
  OverviewChart,
  WarehouseStockChart,
} from "./reports/chart-reports";
import {
  AdjustmentDetails,
  WasteReport,
  AdjustmentReport,
  BrandReport,
  CategoriesReport,
  ExpiryAlerts,
  InventoryInOut,
  InventoryInOutExpiry,
  ProductsReport,
  QuantityAlerts,
} from "./reports/table-reports";
import { ProductSalesReport } from "./reports/product-sales-report";
import { resources } from "./resources";
import { ResourcePage } from "./resources/resource-page";
import { TransfersPage } from "./transfers/transfers-page";
import { NotificationsPage } from "./notifications/notifications-page";
import { OnlineOrdersPage } from "./online-orders/online-orders-page";
import { ShopSettingsPage } from "./settings/shop-settings-page";
import { ChangeLogo } from "./settings/change-logo";
import { POS_SECTIONS, SYSTEM_SECTIONS } from "./settings/definitions";
import { EmailTemplates } from "./settings/email-templates";
import { GroupPermissions } from "./settings/group-permissions";
import { SettingsPage } from "./settings/settings-page";
import { MobileAppSettingsPage } from "./settings/mobile-app-settings-page";
import { ScaleSettingsPage } from "./settings/scale-settings-page";
import { PrintAgentSettingsPage } from "./settings/print-agent-panel";
import { ReturnForm } from "./transactions/return-form";
import { TransactionForm } from "./transactions/transaction-form";
import { UsersPage } from "./users/users-page";
import { CustomerAccountsPage } from "./users/customer-accounts-page";
import { MemberCardsPage, ProductRewardsPage } from "./users/membership-page";

// Pages with their own component. Everything listed in `resources` renders
// through ResourcePage; anything else shows the "planned" placeholder.
const PAGES: Record<string, (params: string[]) => ReactNode> = {
  "people/users": () => <UsersPage />,
  "people/customer-accounts": () => <CustomerAccountsPage />,
  "sales/member-cards": () => <MemberCardsPage />,
  "inventory/product-rewards": () => <ProductRewardsPage />,
  "": () => <DashboardView />,
  transfers: () => <TransfersPage />,
  notifications: () => <NotificationsPage />,
  "shop-settings": () => <ShopSettingsPage />,
  "inventory/products": () => <ProductsView />,
  "inventory/products/add": () => <ProductFormPage />,
  "inventory/import-products": () => <ImportProductsPage />,
  "inventory/products/edit": ([id]) => (
    <ProductFormPage key={id} productId={id} />
  ),
  "inventory/stock-receive/add": () => <TransactionForm kind="stock-receive" />,
  "inventory/stock-issue/add": () => <TransactionForm kind="stock-issue" />,
  "inventory/stock-adjustment/add": () => <TransactionForm kind="adjustment" />,
  "sales/pos-sales/edit": ([id]) => (
    <TransactionForm key={id} kind="sale" recordId={id} />
  ),
  "online-orders": () => <OnlineOrdersPage />,
  "inventory/stock-receive/edit": ([id]) => (
    <TransactionForm key={id} kind="stock-receive" recordId={id} />
  ),
  "inventory/stock-issue/edit": ([id]) => (
    <TransactionForm key={id} kind="stock-issue" recordId={id} />
  ),
  "inventory/stock-adjustment/edit": ([id]) => (
    <TransactionForm key={id} kind="adjustment" recordId={id} />
  ),
  "sales/returns/add": () => <ReturnForm />,
  "settings/system": () => (
    <SettingsPage
      name="system"
      sections={SYSTEM_SECTIONS}
      title={["System Settings", "ការកំណត់ប្រព័ន្ធ"]}
      icon="cog"
    />
  ),
  "settings/pos": () => (
    <SettingsPage
      name="pos"
      sections={POS_SECTIONS}
      title={["POS Settings", "ការកំណត់ POS"]}
      icon="grid"
    />
  ),
  "settings/logo": () => <ChangeLogo />,
  "settings/mobile": () => <MobileAppSettingsPage />,
  "settings/scale": () => <ScaleSettingsPage />,
  "settings/print-agent": () => <PrintAgentSettingsPage />,
  "settings/email-templates": () => <EmailTemplates />,
  "settings/group-permissions/edit": ([id]) => (
    <GroupPermissions key={id} groupId={id} />
  ),
  "reports/overview": () => <OverviewChart />,
  "reports/warehouse-stock": () => <WarehouseStockChart />,
  "reports/category-chart": () => <CategoryChart />,
  "reports/best-sellers": () => <BestSellers />,
  "reports/quantity-alerts": () => <QuantityAlerts />,
  "reports/expiry-alerts": () => <ExpiryAlerts />,
  "reports/brands": () => <BrandReport />,
  "reports/categories": () => <CategoriesReport />,
  "reports/products": () => <ProductsReport />,
  "reports/inventory-in-out": () => <InventoryInOut />,
  "reports/inventory-in-out-expiry": () => <InventoryInOutExpiry />,
  "reports/adjustments": () => <AdjustmentReport />,
  "reports/adjustment-details": () => <AdjustmentDetails />,
  "reports/waste": () => <WasteReport />,
  "reports/product-sales": () => <ProductSalesReport />,
};

export function ModuleView({ segments }: { segments: string[] }) {
  // Remount once stored data is available, so forms that copy saved values
  // into local state (settings, POS defaults ...) start from the real data.
  const hydrated = useHydrated();
  return (
    <Fragment key={hydrated ? "stored" : "seed"}>
      <ModuleContent segments={segments} />
    </Fragment>
  );
}

function ModuleContent({ segments }: { segments: string[] }) {
  const resolved = resolvePath(segments);
  if (!resolved) return null;
  const { module, params } = resolved;
  const page = PAGES[module.id];
  if (page) return <>{page(params)}</>;
  const def = resources[module.id];
  if (def) return <ResourcePage key={def.id} def={def} />;
  return <PlannedModule moduleId={module.id} />;
}
