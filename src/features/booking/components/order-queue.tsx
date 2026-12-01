import Link from "next/link";

import { Countdown } from "@/components/ui/countdown";
import { EmptyState } from "@/components/ui/empty-state";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { ORDER_STATUS, orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";

import type { QueueOrder } from "../queries";
import { attentionReasons } from "../rules";

export function OrderQueue({
  orders,
  empty,
  now,
}: {
  orders: QueueOrder[];
  empty: { title: string; description: string };
  now: number;
}) {
  return (
    <DataTable
      caption="Open orders"
      rows={orders}
      rowKey={(order) => order.order_id}
      empty={<EmptyState {...empty} />}
      columns={[
        {
          header: "Order",
          cell: (order) => (
            <>
              <Link
                href={`/admin/orders/${order.order_id}`}
                className="font-semibold whitespace-nowrap underline"
              >
                {orderReference(order.order_number)}
              </Link>
              <span className="block text-ink-muted">{order.service_name}</span>
            </>
          ),
        },
        { header: "Status", cell: (order) => <StatusBadge status={ORDER_STATUS[order.status]} /> },
        {
          header: "Buyer deadline",
          nowrap: true,
          cell: (order) => (
            <>
              <span className="font-semibold">
                <Countdown until={order.buyer_deadline_at} />
              </span>
              <span className="block text-ink-muted">
                {formatDateTime(order.buyer_deadline_at)}
              </span>
            </>
          ),
        },
        {
          header: "Checker",
          cell: (order) =>
            order.seller_id ? (
              <>
                <Link href={`/admin/sellers/${order.seller_id}`} className="underline">
                  {order.seller_name || "Unnamed"}
                </Link>
                {order.upload_due_at ? (
                  <span className="block text-ink-muted">
                    Upload: <Countdown until={order.upload_due_at} />
                  </span>
                ) : null}
              </>
            ) : (
              <>
                None
                {order.free_checkers === null ? null : (
                  <span className="block whitespace-nowrap text-ink-muted">
                    {order.free_checkers} can take it
                  </span>
                )}
              </>
            ),
        },
        { header: "Buyer", cell: (order) => order.buyer_name || "Unnamed" },
        {
          header: "Attention",
          cell: (order) => {
            const reasons = attentionReasons(order, now);
            return reasons.length === 0 ? (
              <span className="text-ink-muted">Nothing</span>
            ) : (
              <ul className="space-y-1 font-semibold text-warning sm:min-w-40">
                {reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            );
          },
        },
      ]}
    />
  );
}
