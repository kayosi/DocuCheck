import Link from "next/link";

import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { listAllOrders } from "../queries";
import { ORDER_STATUS, orderReference } from "../status";

type Row = Awaited<ReturnType<typeof listAllOrders>>[number];

export function AdminOrdersTable({ orders }: { orders: Row[] }) {
  return (
    <DataTable
      caption="Orders"
      rows={orders}
      rowKey={(order) => order.id}
      empty={
        <EmptyState
          title="No orders yet"
          description="Every order will be listed here, newest first."
        />
      }
      columns={[
        {
          header: "Order",
          nowrap: true,
          cell: (order) => (
            <Link href={`/admin/orders/${order.id}`} className="font-semibold underline">
              {orderReference(order.order_number)}
            </Link>
          ),
        },
        { header: "Check", cell: (order) => order.service_types?.name ?? "Unavailable" },
        { header: "Status", cell: (order) => <StatusBadge status={ORDER_STATUS[order.status]} /> },
        { header: "Buyer", cell: (order) => order.buyer?.full_name || "Unnamed" },
        {
          header: "Checker",
          cell: (order) => (order.seller ? order.seller.full_name || "Unnamed" : "None"),
        },
        { header: "Deadline (EAT)", nowrap: true, cell: (order) => formatDateTime(order.buyer_deadline_at) },
        {
          header: "Buyer price", nowrap: true,
          align: "right",
          cell: (order) =>
            order.order_charges
              ? formatKes(order.order_charges.price_kes_cents)
              : "Not priced",
        },
      ]}
    />
  );
}
