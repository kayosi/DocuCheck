import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { AdminOrdersTable } from "@/features/orders/components/admin-orders-table";
import { LIST_LIMIT, listAllOrders } from "@/features/orders/queries";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Orders" };

export default async function AdminOrdersPage() {
  await requireRole("admin");
  const orders = await listAllOrders();

  return (
    <>
      <PageHeader title="Orders" description={`The ${LIST_LIMIT} most recent orders.`} />
      <Card className="overflow-hidden">
        <AdminOrdersTable orders={orders} />
      </Card>
    </>
  );
}
