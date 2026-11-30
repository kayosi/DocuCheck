import Link from "next/link";

import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";

import { formatAmount } from "../format";
import type { listBuyerPayments } from "../queries";
import { PAYMENT_STATUS } from "../status";

type Row = Awaited<ReturnType<typeof listBuyerPayments>>[number];

/**
 * A buyer's payment attempts. `showOrder` adds a link to each order. An
 * administrator's view links to the review screens instead.
 */
export function PaymentHistory({
  payments,
  showOrder = false,
  forAdmin = false,
}: {
  payments: Row[];
  showOrder?: boolean;
  forAdmin?: boolean;
}) {
  return (
    <DataTable
      caption="Payments"
      rows={payments}
      rowKey={(payment) => payment.id}
      empty={
        <EmptyState
          title="No payments yet"
          description="Each transaction ID you send is listed here with its result."
        />
      }
      columns={[
        { header: "Sent (EAT)", nowrap: true, cell: (p) => formatDateTime(p.created_at) },
        ...(showOrder
          ? [
              {
                header: "Order",
                nowrap: true,
                cell: (p: Row) => (
                  <Link
                    href={
                      forAdmin ? `/admin/orders/${p.order_id}` : `/buyer/orders/${p.order_id}`
                    }
                    className="font-semibold underline"
                  >
                    {p.orders ? orderReference(p.orders.order_number) : "Order"}
                  </Link>
                ),
              },
            ]
          : []),
        {
          header: "Transaction ID",
          cell: (p) =>
            forAdmin ? (
              <Link href={`/admin/payments/${p.id}`} className="break-all underline">
                {p.provider_transaction_id}
              </Link>
            ) : (
              <span className="break-all">{p.provider_transaction_id}</span>
            ),
        },
        {
          header: "Amount asked",
          align: "right",
          nowrap: true,
          cell: (p) => formatAmount(p.currency, p.expected_amount),
        },
        {
          header: "Result",
          cell: (p) => (
            <div className="space-y-1">
              <StatusBadge status={PAYMENT_STATUS[p.status]} />
              {p.failure_reason ? (
                <p className="text-sm text-ink-muted">{p.failure_reason}</p>
              ) : null}
            </div>
          ),
        },
      ]}
    />
  );
}
