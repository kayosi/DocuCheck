import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { BuyerOrdersTable } from "@/features/orders/components/buyer-orders-table";
import { LIST_LIMIT, listBuyerOrders } from "@/features/orders/queries";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Orders" };

export default async function BuyerOrdersPage() {
  const viewer = await requireRole("buyer");
  const orders = await listBuyerOrders(viewer.id);

  return (
    <>
      <PageHeader title="Orders" description={`Your ${LIST_LIMIT} most recent orders.`} />
      <Card className="overflow-hidden">
        <BuyerOrdersTable orders={orders} />
      </Card>
    </>
  );
}
