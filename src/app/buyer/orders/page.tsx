import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { BuyerOrdersTable } from "@/features/orders/components/buyer-orders-table";
import { pageBuyerOrders } from "@/features/orders/queries";
import { ORDER_VIEWS, toOrderView, toPageNumber, type OrderView } from "@/features/orders/rules";
import { cn } from "@/lib/cn";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Orders" };

const address = (view: OrderView, page = 1) =>
  ({
    pathname: "/buyer/orders",
    query: { ...(view === "all" ? {} : { view }), ...(page > 1 ? { page } : {}) },
  }) as const;

export default async function BuyerOrdersPage({ searchParams }: PageProps<"/buyer/orders">) {
  const viewer = await requireRole("buyer");
  const query = await searchParams;
  const view = toOrderView(query.view);
  const page = toPageNumber(query.page);
  const { orders, hasOlder } = await pageBuyerOrders(viewer.id, view, page);

  return (
    <>
      <PageHeader
        title="Orders"
        description="Every order you have placed, newest first."
        action={
          <Link href="/buyer/orders/new" className={buttonStyles()}>
            New order
          </Link>
        }
      />
      <nav aria-label="Filter orders" className="mb-4 flex gap-2">
        {(Object.keys(ORDER_VIEWS) as OrderView[]).map((key) => (
          <Link
            key={key}
            href={address(key)}
            aria-current={key === view ? "page" : undefined}
            className={cn(
              buttonStyles({ variant: "secondary", size: "sm" }),
              "min-h-11",
              key === view && "border-brand bg-brand-soft",
            )}
          >
            {ORDER_VIEWS[key]}
          </Link>
        ))}
      </nav>
      <Card className="overflow-hidden">
        <BuyerOrdersTable
          orders={orders}
          empty={
            view === "all" && page === 1 ? undefined : (
              <EmptyState
                title="Nothing here"
                description={
                  page > 1
                    ? "There are no older orders."
                    : view === "open"
                      ? "You have no open orders."
                      : "You have no completed or cancelled orders."
                }
              />
            )
          }
        />
      </Card>
      {page > 1 || hasOlder ? (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3">
          {page > 1 ? (
            <Link
              href={address(view, page - 1)}
              className={buttonStyles({ variant: "secondary" })}
            >
              Newer orders
            </Link>
          ) : (
            <span />
          )}
          {hasOlder ? (
            <Link
              href={address(view, page + 1)}
              className={buttonStyles({ variant: "secondary" })}
            >
              Older orders
            </Link>
          ) : null}
        </nav>
      ) : null}
    </>
  );
}
