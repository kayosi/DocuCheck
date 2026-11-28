import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { formatKes, formatUsdt } from "@/lib/money";

import type { listBuyerOrders } from "../queries";
import { ORDER_STATUS, orderReference } from "../status";

type Row = Awaited<ReturnType<typeof listBuyerOrders>>[number];

export function BuyerOrdersTable({ orders }: { orders: Row[] }) {
  return (
    <DataTable
      caption="Your orders"
      rows={orders}
      rowKey={(order) => order.id}
      empty={
        <EmptyState
          title="No orders yet"
          description="Ordering is not open yet. Your orders and their progress will appear here."
        />
      }
      columns={[
        { header: "Order", nowrap: true, cell: (order) => orderReference(order.order_number) },
        { header: "Check", cell: (order) => order.service_types?.name ?? "Unavailable" },
        { header: "Status", cell: (order) => <StatusBadge status={ORDER_STATUS[order.status]} /> },
        { header: "Deadline (EAT)", nowrap: true, cell: (order) => formatDateTime(order.buyer_deadline_at) },
        {
          header: "Price", nowrap: true,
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
