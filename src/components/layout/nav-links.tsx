"use client";

import {
  BadgeCheck,
  Banknote,
  ClipboardList,
  CreditCard,
  FileText,
  Landmark,
  LayoutDashboard,
  ListChecks,
  ScrollText,
  ShieldAlert,
  Tags,
  UserRound,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/cn";

import { isActiveNavItem, type NavIcon, type NavItem } from "./navigation";

const ICONS: Record<NavIcon, LucideIcon> = {
  overview: LayoutDashboard,
  orders: FileText,
  jobs: ClipboardList,
  payments: CreditCard,
  finance: Landmark,
  earnings: Wallet,
  sellers: Users,
  claims: ShieldAlert,
  audit: ScrollText,
  account: UserRound,
  apply: BadgeCheck,
  rates: Banknote,
  checkTypes: ListChecks,
  pricing: Tags,
};

export function NavLinks({
  items,
  onNavigate,
}: {
  items: NavItem[];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <ul className="space-y-1">
      {items.map((item) => {
        const Icon = ICONS[item.icon];
        const active = isActiveNavItem(pathname, item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-control px-3 text-[0.9375rem]",
                active ? "font-bold" : "text-ink-muted hover:bg-canvas hover:text-ink",
              )}
            >
              <Icon aria-hidden className="size-5 shrink-0" />
              <span className={cn(active && "marked")}>{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
