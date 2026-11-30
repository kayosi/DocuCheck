import Link from "next/link";

import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { orderReference } from "@/features/orders/status";
import { PaymentHistory } from "@/features/payments/components/payment-history";
import {
  getBuyerCreditBalance,
  HISTORY_LIMIT,
  listBuyerPayments,
  listCreditEntries,
} from "@/features/payments/queries";
import { REFUND_METHODS, type RefundMethod } from "@/features/payments/rules";
import { CREDIT_ENTRY_LABELS } from "@/features/payments/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Payments and credit" };

export default async function BuyerPaymentsPage() {
  const viewer = await requireRole("buyer");
  const [balance, entries, payments] = await Promise.all([
    getBuyerCreditBalance(viewer.id),
    listCreditEntries(viewer.id),
    listBuyerPayments(viewer.id),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments and credit"
        description={`Your ${HISTORY_LIMIT} most recent payments and credit entries.`}
      />
      <SummaryStrip
        items={[
          {
            label: "Website credit",
            value: formatKes(balance),
            hint: "Use it on any order that is awaiting payment.",
          },
        ]}
      />
      <Card className="overflow-hidden">
        <CardHeader title="Credit history" />
        <DataTable
          caption="Credit history"
          rows={entries}
          rowKey={(entry) => entry.id}
          empty={
            <EmptyState
              title="No credit yet"
              description="Cancelled paid orders are returned to you here as website credit."
            />
          }
          columns={[
            { header: "Date (EAT)", nowrap: true, cell: (e) => formatDateTime(e.created_at) },
            {
              header: "What happened",
              cell: (e) => (
                <>
                  {CREDIT_ENTRY_LABELS[e.entry_type]}
                  {e.entry_type === "cash_refund" && e.external_reference ? (
                    <span className="block text-sm break-all text-ink-muted">
                      {REFUND_METHODS[e.refund_method as RefundMethod] ?? "Sent"}, reference{" "}
                      {e.external_reference}
                    </span>
                  ) : null}
                </>
              ),
            },
            {
              header: "Order",
              nowrap: true,
              cell: (e) =>
                e.order_id && e.orders ? (
                  <Link href={`/buyer/orders/${e.order_id}`} className="font-semibold underline">
                    {orderReference(e.orders.order_number)}
                  </Link>
                ) : (
                  "None"
                ),
            },
            {
              header: "Amount",
              align: "right",
              nowrap: true,
              cell: (e) =>
                `${e.amount_kes_cents > 0 ? "+" : ""}${formatKes(e.amount_kes_cents)}`,
            },
          ]}
        />
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Payment history" />
        <PaymentHistory payments={payments} showOrder />
      </Card>
    </div>
  );
}
