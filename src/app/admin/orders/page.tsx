import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { BookingSwitch } from "@/features/booking/components/admin-forms";
import { OrderQueue } from "@/features/booking/components/order-queue";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { getBookingControls, listOrderQueue } from "@/features/booking/queries";
import {
  inView,
  isSchedulerStale,
  QUEUE_VIEWS,
  toQueueView,
  type QueueView,
} from "@/features/booking/rules";
import { AdminOrdersTable } from "@/features/orders/components/admin-orders-table";
import { LIST_LIMIT, listAllOrders } from "@/features/orders/queries";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Orders" };

const EMPTY: Record<Exclude<QueueView, "all">, { title: string; description: string }> = {
  attention: {
    title: "Nothing needs attention",
    description: "Unscanned files, stuck orders and waiting payments are listed here.",
  },
  waiting: {
    title: "No orders waiting",
    description: "Paid orders without a checker are listed here.",
  },
  working: { title: "No orders being checked", description: "Booked orders are listed here." },
  unpaid: { title: "No unpaid orders", description: "Orders awaiting payment are listed here." },
};

export default async function AdminOrdersPage({ searchParams }: PageProps<"/admin/orders">) {
  await requireRole("admin");
  const view = toQueueView((await searchParams).view);
  await runDeadlineSweep();
  const [queue, controls, recent] = await Promise.all([
    listOrderQueue(),
    getBookingControls(),
    view === "all" ? listAllOrders() : null,
  ]);
  // One moment for every count and reason on the page.
  const now = new Date().getTime();
  const ranAt = controls.deadlineJob?.ran_at ?? null;

  return (
    <div className="space-y-6">
      <AutoRefresh seconds={30} />
      <PageHeader title="Orders" />

      <Card>
        <CardBody className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="flex flex-wrap items-center gap-2 font-semibold">
              Booking
              <Badge tone={controls.open ? "success" : "warning"}>
                {controls.open ? "Open" : "Paused"}
              </Badge>
            </p>
            <p className="mt-1 text-sm text-ink-muted">
              {controls.open
                ? "Approved checkers can book paid files. Report upload is not built yet, so booked jobs will end as missed deadlines."
                : "Nobody can book. Report upload is not built yet: open booking only for testing."}
            </p>
          </div>
          <BookingSwitch open={controls.open} />
        </CardBody>
      </Card>

      {isSchedulerStale(ranAt, now) ? (
        <Alert tone="warning" title="The deadline job is not running">
          {ranAt ? `It last ran ${formatDateTime(ranAt)} EAT. ` : "It has never run. "}
          Until a scheduler calls it, deadlines are applied only when a checker or administrator
          opens a work page. See the booking guide.
        </Alert>
      ) : controls.deadlineJob && controls.deadlineJob.failures > 0 ? (
        <Alert tone="danger" title="The last deadline check had failures">
          {controls.deadlineJob.failures} order(s) could not be processed. Check the server log.
        </Alert>
      ) : null}

      <nav aria-label="Order views">
        <ul className="flex flex-wrap gap-2">
          {(Object.keys(QUEUE_VIEWS) as QueueView[]).map((key) => (
            <li key={key}>
              <Link
                href={`/admin/orders?view=${key}`}
                aria-current={view === key ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center gap-2 rounded-control border px-3 text-sm font-semibold",
                  view === key
                    ? "border-ink bg-ink text-white"
                    : "border-line-strong bg-surface hover:bg-subtle",
                )}
              >
                {QUEUE_VIEWS[key]}
                {key === "all" ? null : (
                  <span className="tabular-nums">
                    {queue.filter((order) => inView(order, key, now)).length}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      <Card className="overflow-hidden">
        {view === "all" ? (
          <>
            <p className="border-b border-line px-4 py-3 text-sm text-ink-muted sm:px-6">
              The {LIST_LIMIT} most recent orders.
            </p>
            <AdminOrdersTable orders={recent ?? []} />
          </>
        ) : (
          <OrderQueue
            orders={queue.filter((order) => inView(order, view, now))}
            empty={EMPTY[view]}
            now={now}
          />
        )}
      </Card>
    </div>
  );
}
