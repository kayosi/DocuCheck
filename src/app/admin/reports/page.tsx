import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { LATE_KIND_LABELS } from "@/features/ops/labels";
import { listLateJobs, listSalesByDay, listSellerPerformance } from "@/features/ops/queries";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Reports" };

const DAYS = 30;

export default async function AdminReportsPage() {
  await requireRole("admin");
  const [sales, performance, late] = await Promise.all([
    listSalesByDay(DAYS),
    listSellerPerformance(),
    listLateJobs(),
  ]);
  const total = sales.reduce(
    (sum, d) => ({
      orders: sum.orders + d.completed_orders,
      sales: sum.sales + d.sales_kes_cents,
      cost: sum.cost + d.seller_cost_kes_cents,
    }),
    { orders: 0, sales: 0, cost: 0 },
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        description={`Completed orders in the last ${DAYS} days, by the day they completed. Margin is the buyer price less the checker's agreed amount; provider fees are not included.`}
      />
      <SummaryStrip
        items={[
          { label: "Completed orders", value: total.orders },
          { label: "Sales", value: formatKes(total.sales) },
          { label: "Paid to checkers", value: formatKes(total.cost) },
          { label: "Platform margin", value: formatKes(total.sales - total.cost) },
        ]}
      />

      <Card className="overflow-hidden">
        <CardHeader title="Late jobs" description="Checkers past or close to their upload deadline." />
        <DataTable
          caption="Late jobs"
          rows={late}
          rowKey={(l) => `${l.kind}-${l.order_id}-${l.due_at}`}
          empty={<EmptyState title="No late jobs" description="Every active job is on time." />}
          columns={[
            {
              header: "Status",
              cell: (l) => (
                <Badge tone={l.kind === "due_soon" ? "warning" : "danger"}>
                  {LATE_KIND_LABELS[l.kind] ?? l.kind}
                </Badge>
              ),
            },
            { header: "Order", nowrap: true, cell: (l) => orderReference(l.order_number) },
            { header: "Checker", cell: (l) => l.seller_name || "Not named" },
            { header: "Time (EAT)", nowrap: true, cell: (l) => formatDateTime(l.due_at) },
          ]}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Checker performance" description="All time, except where stated." />
        <DataTable
          caption="Checker performance"
          rows={performance}
          rowKey={(p) => p.seller_id}
          empty={<EmptyState title="No checkers yet" description="Approved checkers appear here." />}
          columns={[
            { header: "Checker", cell: (p) => p.seller_name || "Not named" },
            { header: "Completed", align: "right", cell: (p) => p.completed_jobs },
            {
              header: "Average delivery",
              align: "right",
              nowrap: true,
              cell: (p) => (p.avg_delivery_minutes === null ? "None yet" : `${p.avg_delivery_minutes} min`),
            },
            {
              header: "On time",
              align: "right",
              cell: (p) => (p.on_time_percent === null ? "None yet" : `${p.on_time_percent}%`),
            },
            { header: "Missed (30 days)", align: "right", cell: (p) => `${p.missed_last_30_days} of ${p.missed_deadlines}` },
            { header: "Complaints", align: "right", cell: (p) => p.complaints },
          ]}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Sales by day" />
        <DataTable
          caption="Sales by day"
          rows={sales.filter((d) => d.completed_orders > 0)}
          rowKey={(d) => d.day}
          empty={<EmptyState title="No completed orders" description="Days with completed orders appear here." />}
          columns={[
            { header: "Day", nowrap: true, cell: (d) => d.day },
            { header: "Orders", align: "right", cell: (d) => d.completed_orders },
            { header: "Sales", align: "right", nowrap: true, cell: (d) => formatKes(d.sales_kes_cents) },
            { header: "Checkers", align: "right", nowrap: true, cell: (d) => formatKes(d.seller_cost_kes_cents) },
            { header: "Margin", align: "right", nowrap: true, cell: (d) => formatKes(d.margin_kes_cents) },
          ]}
        />
      </Card>
    </div>
  );
}
