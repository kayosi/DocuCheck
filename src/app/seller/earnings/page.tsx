import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { listSellerEarnings, listSellerPayouts } from "@/features/earnings/queries";
import { EARNING_STATUS } from "@/features/earnings/status";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Earnings" };

export default async function SellerEarningsPage() {
  const viewer = await requireRole("seller");
  const [earnings, payouts] = await Promise.all([
    listSellerEarnings(viewer.id),
    listSellerPayouts(viewer.id),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title="Earnings" description="Your 50 most recent earnings and payouts." />
      <Card className="overflow-hidden">
        <CardHeader title="Earnings by order" />
        <DataTable
          caption="Earnings by order"
          rows={earnings}
          rowKey={(earning) => earning.id}
          empty={
            <EmptyState
              title="No earnings yet"
              description="The amount you earn for each delivered order will appear here."
            />
          }
          columns={[
            {
              header: "Order", nowrap: true,
              cell: (earning) =>
                earning.orders ? orderReference(earning.orders.order_number) : "Past job",
            },
            { header: "Date (EAT)", nowrap: true, cell: (earning) => formatDateTime(earning.created_at) },
            {
              header: "Status",
              cell: (earning) => (
                <>
                  <StatusBadge status={EARNING_STATUS[earning.status]} />
                  {earning.status === "held" ? (
                    <span className="mt-1 block text-ink-muted">{earning.hold_reason}</span>
                  ) : null}
                </>
              ),
            },
            {
              header: "Amount", nowrap: true,
              align: "right",
              cell: (earning) => formatKes(earning.amount_kes_cents),
            },
          ]}
        />
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Payouts" />
        <DataTable
          caption="Payouts"
          rows={payouts}
          rowKey={(payout) => payout.id}
          empty={
            <EmptyState
              title="No payouts yet"
              description="Payments the administrator sends you will be recorded here."
            />
          }
          columns={[
            { header: "Paid (EAT)", nowrap: true, cell: (payout) => formatDateTime(payout.paid_at) },
            { header: "Method", cell: (payout) => payout.method.replaceAll("_", " ") },
            { header: "Reference", cell: (payout) => payout.external_reference },
            {
              header: "Amount", nowrap: true,
              align: "right",
              cell: (payout) => formatKes(payout.amount_kes_cents),
            },
          ]}
        />
      </Card>
    </div>
  );
}
