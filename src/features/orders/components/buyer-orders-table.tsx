import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { Countdown } from "@/components/ui/countdown";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { formatKes, formatUsdt } from "@/lib/money";

import type { listBuyerOrders } from "../queries";
import { DEADLINE_RUNNING, ORDER_STATUS, orderReference } from "../status";

type Row = Awaited<ReturnType<typeof listBuyerOrders>>[number];

const NO_ORDERS = (
  <EmptyState
    title="No orders yet"
    description="Upload a document to place your first order. Its progress appears here."
    action={
      <Link href="/buyer/orders/new" className={buttonStyles()}>
        New order
      </Link>
    }
  />
);

export function BuyerOrdersTable({
  orders,
  empty = NO_ORDERS,
}: {
  orders: Row[];
  empty?: React.ReactNode;
}) {
  return (
    <DataTable
      caption="Your orders"
      rows={orders}
      rowKey={(order) => order.id}
      empty={empty}
      columns={[
        {
          header: "Order",
          nowrap: true,
          cell: (order) => (
            <Link
              href={`/buyer/orders/${order.id}`}
              className="inline-block py-1 font-semibold text-brand underline"
            >
              {orderReference(order.order_number)}
            </Link>
          ),
        },
        { header: "Check", cell: (order) => order.service_types?.name ?? "Unavailable" },
        { header: "Status", cell: (order) => <StatusBadge status={ORDER_STATUS[order.status]} /> },
        {
          header: "Deadline (EAT)",
          nowrap: true,
          cell: (order) => (
            <>
              <span className="block">{formatDateTime(order.buyer_deadline_at)}</span>
              {DEADLINE_RUNNING.includes(order.status) ? (
                <span className="block text-ink-muted">
                  <Countdown until={order.buyer_deadline_at} />
                </span>
              ) : null}
            </>
          ),
        },
        {
          header: "Price",
          nowrap: true,
          align: "right",
          cell: (order) =>
            order.order_charges ? (
              <>
                <span className="block">{formatKes(order.order_charges.price_kes_cents)}</span>
                <span className="block text-ink-muted">
                  {formatUsdt(order.order_charges.price_usdt)}
                </span>
              </>
            ) : (
              "Not priced"
            ),
        },
      ]}
    />
  );
}
