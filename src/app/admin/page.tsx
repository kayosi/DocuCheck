import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { requireRole } from "@/features/auth/session";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { listOrderQueue } from "@/features/booking/queries";
import { inView } from "@/features/booking/rules";
import { countUnresolvedClaims } from "@/features/claims/queries";
import { getSystemHealth } from "@/features/ops/queries";
import { listUnpaidPayLater } from "@/features/pay-later/queries";
import { countFailedNotifications } from "@/features/notifications/queries";
import { AdminOrdersTable } from "@/features/orders/components/admin-orders-table";
import { countOrdersWithStatus, listAllOrders } from "@/features/orders/queries";
import { countPendingPayments } from "@/features/payments/queries";
import { countPendingApplications, countPendingRates } from "@/features/sellers/queries";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Overview" };

export default async function AdminOverviewPage() {
  await requireRole("admin");
  await runDeadlineSweep();
  const [applications, rates, waiting, payments, claims, failures, recent, queue, health, unpaid] = await Promise.all([
    countPendingApplications(),
    countPendingRates(),
    countOrdersWithStatus("available"),
    countPendingPayments(),
    countUnresolvedClaims(),
    countFailedNotifications(),
    listAllOrders(10),
    listOrderQueue(),
    getSystemHealth(),
    listUnpaidPayLater(),
  ]);
  const staleJobs = health.jobs.filter((job) => job.stale);
  const overdueUnpaid = unpaid.filter(
    (order) => order.payment_due_at && new Date(order.payment_due_at) <= new Date(),
  ).length;
  const attention = queue.filter((order) => inView(order, "attention")).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Overview" description="What needs your attention right now." />
      {staleJobs.length > 0 ? (
        <Alert tone="danger" title="Scheduled jobs are not running">
          Deadlines, payment checks and notices are paused until your scheduler calls
          /api/jobs/run again.{" "}
          <Link href="/admin/health" className="font-semibold underline">
            See system health
          </Link>
        </Alert>
      ) : null}
      <SummaryStrip
        items={[
          {
            label: "Orders needing attention",
            value: (
              <Link href="/admin/orders?view=attention" className="underline">
                {attention}
                <span className="sr-only"> orders needing attention</span>
              </Link>
            ),
          },
          {
            label: "Overdue pay-later orders",
            value: (
              <Link href="/admin/pay-later" className="underline">
                {overdueUnpaid}
                <span className="sr-only"> overdue pay-later orders</span>
              </Link>
            ),
          },
          { label: "Applications to review", value: applications },
          { label: "Rates to approve", value: rates },
          { label: "Orders waiting for a checker", value: waiting },
          {
            label: "Payments to verify",
            value: (
              <Link href="/admin/payments" className="underline">
                {payments}
                <span className="sr-only"> payments to verify</span>
              </Link>
            ),
          },
          { label: "Unresolved claims", value: claims },
          { label: "Failed notifications", value: failures },
        ]}
      />
      <Card className="overflow-hidden">
        <CardHeader
          title="Recent orders"
          action={
            <Link href="/admin/orders" className={buttonStyles({ variant: "secondary", size: "sm" })}>
              View all orders
            </Link>
          }
        />
        <AdminOrdersTable orders={recent} />
      </Card>
    </div>
  );
}
