import type { Role } from "@/features/auth/roles";
import type { Route } from "next";

export type NavIcon =
  | "overview"
  | "orders"
  | "jobs"
  | "pool"
  | "notifications"
  | "payments"
  | "finance"
  | "earnings"
  | "sellers"
  | "claims"
  | "audit"
  | "account"
  | "apply"
  | "rates"
  | "checkTypes"
  | "pricing"
  | "scans"
  | "payLater"
  | "payouts"
  | "reports"
  | "health"
  | "aiServices"
  | "subscriptions"
  | "addCredit"
  | "topups"
  | "support"
  | "homework";

export type NavItem = { href: Route; label: string; icon: NavIcon };

export const NAVIGATION: Record<Role, NavItem[]> = {
  buyer: [
    { href: "/buyer", label: "Overview", icon: "overview" },
    { href: "/buyer/orders", label: "Orders", icon: "orders" },
    { href: "/buyer/services", label: "AI services", icon: "aiServices" },
    { href: "/buyer/payments", label: "Payments", icon: "payments" },
    { href: "/buyer/homework", label: "Homework help", icon: "homework" },
    { href: "/buyer/credit", label: "Add credit", icon: "addCredit" },
    { href: "/buyer/notifications", label: "Notifications", icon: "notifications" },
    { href: "/buyer/help", label: "Get help", icon: "claims" },
    { href: "/buyer/apply", label: "Become a checker", icon: "apply" },
    { href: "/buyer/account", label: "Account", icon: "account" },
  ],
  seller: [
    { href: "/seller", label: "Overview", icon: "overview" },
    { href: "/seller/pool", label: "Open files", icon: "pool" },
    { href: "/seller/jobs", label: "My jobs", icon: "jobs" },
    { href: "/seller/notifications", label: "Notifications", icon: "notifications" },
    { href: "/seller/rates", label: "Rates", icon: "rates" },
    { href: "/seller/earnings", label: "Earnings", icon: "earnings" },
    { href: "/seller/account", label: "Account", icon: "account" },
  ],
  admin: [
    { href: "/admin", label: "Overview", icon: "overview" },
    { href: "/admin/orders", label: "Orders", icon: "orders" },
    { href: "/admin/notifications", label: "Notifications", icon: "notifications" },
    { href: "/admin/payments", label: "Payments", icon: "payments" },
    { href: "/admin/topups", label: "Top-ups", icon: "topups" },
    { href: "/admin/finance", label: "Finance", icon: "finance" },
    { href: "/admin/pay-later", label: "Pay later", icon: "payLater" },
    { href: "/admin/payouts", label: "Payouts", icon: "payouts" },
    { href: "/admin/sellers", label: "Sellers", icon: "sellers" },
    { href: "/admin/check-types", label: "Check types", icon: "checkTypes" },
    { href: "/admin/pricing", label: "Pricing", icon: "pricing" },
    { href: "/admin/services", label: "AI services", icon: "aiServices" },
    { href: "/admin/subscriptions", label: "Subscriptions", icon: "subscriptions" },
    { href: "/admin/homework", label: "Homework help", icon: "homework" },
    { href: "/admin/support", label: "Live chat", icon: "support" },
    { href: "/admin/claims", label: "Claims", icon: "claims" },
    { href: "/admin/scans", label: "Scans", icon: "scans" },
    { href: "/admin/reports", label: "Reports", icon: "reports" },
    { href: "/admin/health", label: "System health", icon: "health" },
    { href: "/admin/audit", label: "Audit log", icon: "audit" },
    { href: "/admin/account", label: "Account", icon: "account" },
  ],
};

export const ROLE_LABELS: Record<Role, string> = {
  buyer: "Buyer",
  seller: "Checker",
  admin: "Administrator",
};

/** The overview link matches only itself; others also match their sub-pages. */
export function isActiveNavItem(pathname: string, href: string): boolean {
  const isOverview = href.split("/").length === 2;
  return pathname === href || (!isOverview && pathname.startsWith(`${href}/`));
}
