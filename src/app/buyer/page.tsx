import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { requireRole } from "@/features/auth/session";
import { BuyerOrdersTable } from "@/features/orders/components/buyer-orders-table";
import { countOpenBuyerOrders, listBuyerOrders } from "@/features/orders/queries";
import { getBuyerCreditBalance, getPayLaterStatus } from "@/features/payments/queries";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Overview" };

const PAY_LATER_LABELS = {
  approved: "Approved",
  suspended: "Suspended",
  revoked: "Revoked",
} as const;

export default async function BuyerOverviewPage() {
  const viewer = await requireRole("buyer");
  const [openOrders, credit, payLater, recent] = await Promise.all([
    countOpenBuyerOrders(viewer.id),
    getBuyerCreditBalance(viewer.id),
    getPayLaterStatus(viewer.id),
    listBuyerOrders(viewer.id, 5),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title={viewer.fullName ? `Hello, ${viewer.fullName}` : "Overview"} />
      <SummaryStrip
        items={[
          { label: "Open orders", value: openOrders },
          { label: "Website credit", value: formatKes(credit) },
          {
            label: "Pay later",
            value: payLater ? PAY_LATER_LABELS[payLater] : "Not enabled",
            hint: payLater ? undefined : "Orders are paid before checking starts.",
          },
        ]}
      />
      <Card>
        <CardHeader
          title="Recent orders"
          action={
            <Link href="/buyer/orders" className={buttonStyles({ variant: "secondary", size: "sm" })}>
              View all orders
            </Link>
          }
        />
        <BuyerOrdersTable orders={recent} />
      </Card>
    </div>
  );
}
