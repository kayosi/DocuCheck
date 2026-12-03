import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DoneNotice } from "@/components/ui/done-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import { HelpForm } from "@/features/claims/components/claim-forms";
import { listBuyerClaims } from "@/features/claims/queries";
import { CLAIM_CATEGORY, CLAIM_STATUS } from "@/features/claims/status";
import { listBuyerOrders } from "@/features/orders/queries";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Get help" };

export default async function BuyerHelpPage({ searchParams }: PageProps<"/buyer/help">) {
  const viewer = await requireRole("buyer");
  const [claims, orders, { done }] = await Promise.all([
    listBuyerClaims(),
    listBuyerOrders(viewer.id),
    searchParams,
  ]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Get help"
        description="Tell the administrator about a payment problem, ask for a cash refund, or report a leaked document. To report a problem with delivered reports, open the order."
      />
      <DoneNotice done={done} />
      <Card>
        <CardHeader title="Contact the administrator" />
        <CardBody>
          <HelpForm
            orders={orders.map((order) => ({
              id: order.id,
              reference: orderReference(order.order_number),
            }))}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Your reports" />
        {claims.length === 0 ? (
          <CardBody>
            <EmptyState title="Nothing reported" description="Problems you report appear here with their outcome." />
          </CardBody>
        ) : (
          <ul className="divide-y divide-line">
            {claims.map((claim) => (
              <li key={claim.claim_id} className="space-y-1 px-4 py-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    {CLAIM_CATEGORY[claim.category]}
                    {claim.order_number ? `, ${orderReference(claim.order_number)}` : ""}
                  </p>
                  <StatusBadge status={CLAIM_STATUS[claim.status]} />
                </div>
                <p className="text-sm text-ink-muted">Reported {formatDateTime(claim.opened_at)} (EAT)</p>
                {claim.resolution_note ? <p>Decision: {claim.resolution_note}</p> : null}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
