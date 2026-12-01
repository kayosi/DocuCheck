import { Bell } from "lucide-react";
import Link from "next/link";

import { homePathFor } from "@/features/auth/roles";
import type { Viewer } from "@/features/auth/session";
import { countUnreadNotifications } from "@/features/notifications/queries";
import { logger } from "@/lib/logger";

import { AccountSummary } from "./account-summary";
import { Brand } from "./brand";
import { MobileNav } from "./mobile-nav";
import { NavLinks, UnreadCount } from "./nav-links";
import { NAVIGATION } from "./navigation";

import type { Route } from "next";

/** The frame shared by the buyer, checker and administrator areas. */
export async function AppShell({
  viewer,
  children,
}: {
  viewer: Viewer;
  children: React.ReactNode;
}) {
  const items = NAVIGATION[viewer.role];
  const home = homePathFor(viewer.role);
  // A count that cannot load must not take the whole page with it.
  const unread = await countUnreadNotifications(viewer.id).catch((error: unknown) => {
    logger.error("Could not count notifications", { error });
    return 0;
  });

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_minmax(0,1fr)]">
      <a
        href="#content"
        className="sr-only z-10 rounded-control bg-surface px-4 py-2 font-semibold focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface p-4 lg:flex">
        <Brand href={home} className="px-3" />
        <nav aria-label="Main" className="mt-6 flex-1 overflow-y-auto">
          <NavLinks items={items} unread={unread} />
        </nav>
        <div className="border-t border-line px-3 pt-4">
          <AccountSummary viewer={viewer} />
        </div>
      </aside>

      <header className="sticky top-0 z-[1] flex items-center justify-between border-b border-line bg-surface py-2 pr-2 pl-4 lg:hidden">
        <Brand href={home} />
        <div className="flex items-center gap-1">
          {unread > 0 ? (
            <Link
              href={`${home}/notifications` as Route}
              className="flex min-h-11 items-center gap-1.5 rounded-control px-2 hover:bg-canvas"
            >
              <Bell aria-hidden className="size-5" />
              <span className="sr-only">Notifications</span>
              <UnreadCount count={unread} />
            </Link>
          ) : null}
          <MobileNav items={items} unread={unread} footer={<AccountSummary viewer={viewer} />} />
        </div>
      </header>

      <main id="content" className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10">
        {children}
      </main>
    </div>
  );
}
