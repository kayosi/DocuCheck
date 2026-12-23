"use client";

import {
  BadgeCheck,
  Banknote,
  Bell,
  ClipboardList,
  CreditCard,
  FileText,
  Inbox,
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
  ScanSearch,
  Activity,
  BarChart3,
  Clock,
  HandCoins,
  Repeat,
  Sparkles,
  CirclePlus,
  ArrowDownToLine,
  GraduationCap,
  MessagesSquare,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/cn";

import { isActiveNavItem, type NavIcon, type NavItem } from "./navigation";

const ICONS: Record<NavIcon, LucideIcon> = {
  overview: LayoutDashboard,
  orders: FileText,
  jobs: ClipboardList,
  pool: Inbox,
  notifications: Bell,
  payments: CreditCard,
  finance: Landmark,
  earnings: Wallet,
  sellers: Users,
  claims: ShieldAlert,
  scans: ScanSearch,
  payLater: Clock,
  payouts: HandCoins,
  reports: BarChart3,
  health: Activity,
  audit: ScrollText,
  account: UserRound,
  apply: BadgeCheck,
  rates: Banknote,
  checkTypes: ListChecks,
  pricing: Tags,
  aiServices: Sparkles,
  subscriptions: Repeat,
  addCredit: CirclePlus,
  topups: ArrowDownToLine,
  support: MessagesSquare,
  homework: GraduationCap,
};

export function NavLinks({
  items,
  unread = 0,
  onNavigate,
}: {
  items: NavItem[];
  /** Unread notifications, shown beside that link. */
  unread?: number;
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
                active
                  ? "bg-brand-soft font-semibold text-brand shadow-[inset_3px_0_0_var(--color-gold)]"
                  : "text-ink-muted hover:bg-canvas hover:text-ink",
              )}
            >
              <Icon aria-hidden className="size-5 shrink-0" />
              <span>{item.label}</span>
              {item.icon === "notifications" && unread > 0 ? <UnreadCount count={unread} /> : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function UnreadCount({ count }: { count: number }) {
  return (
    <span className="ml-auto min-w-6 rounded-full bg-gold px-1.5 text-center text-sm font-bold text-brand tabular-nums">
      {count > 99 ? "99+" : count}
      <span className="sr-only"> unread</span>
    </span>
  );
}
