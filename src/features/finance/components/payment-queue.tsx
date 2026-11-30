import Link from "next/link";

import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { orderReference } from "@/features/orders/status";
import { formatAmount } from "@/features/payments/format";
import { PAYMENT_STATUS } from "@/features/payments/status";
import { formatDateTime } from "@/lib/dates";

import type { listPendingPayments } from "../queries";

type Row = Awaited<ReturnType<typeof listPendingPayments>>[number];

export function PaymentQueue({
  caption,
  payments,
  empty,
}: {
  caption: string;
  payments: Row[];
  empty: { title: string; description: string };
}) {
  return (
    <DataTable
      caption={caption}
      rows={payments}
      rowKey={(payment) => payment.id}
      empty={<EmptyState {...empty} />}
      columns={[
        {
          header: "Transaction ID",
          cell: (p) => (
            <>
              <Link href={`/admin/payments/${p.id}`} className="font-semibold break-all underline">
                <span className="sr-only">
                  {p.status === "pending" || p.status === "mismatch" ? "Review" : "View"} payment{" "}
                </span>
                {p.provider_transaction_id}
              </Link>
              <span className="block text-ink-muted">Sent {formatDateTime(p.created_at)}</span>
            </>
          ),
        },
        {
          header: "Order",
          cell: (p) => (
            <>
              <span className="block whitespace-nowrap">
                {p.orders ? orderReference(p.orders.order_number) : "Unavailable"}
              </span>
              <span className="block text-ink-muted">{p.buyer?.full_name || "Unnamed"}</span>
            </>
          ),
        },
        {
          header: "Amount asked",
          align: "right",
          nowrap: true,
          cell: (p) => formatAmount(p.currency, p.expected_amount),
        },
        { header: "Status", cell: (p) => <StatusBadge status={PAYMENT_STATUS[p.status]} /> },
      ]}
    />
  );
}
