import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { listClaims } from "@/features/claims/queries";
import { CLAIM_CATEGORY, CLAIM_SEVERITY, CLAIM_STATUS } from "@/features/claims/status";
import { orderReference } from "@/features/orders/status";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Claims" };

export default async function AdminClaimsPage() {
  await requireRole("admin");
  const claims = await listClaims();

  return (
    <>
      <PageHeader title="Claims" description="The 50 most recent problems reported by buyers." />
      <Card className="overflow-hidden">
        <DataTable
          caption="Claims"
          rows={claims}
          rowKey={(claim) => claim.id}
          empty={
            <EmptyState
              title="No claims"
              description="Problems that buyers report about delivered orders will appear here."
            />
          }
          columns={[
            {
              header: "Order", nowrap: true,
              cell: (claim) =>
                claim.orders ? orderReference(claim.orders.order_number) : "Unavailable",
            },
            { header: "Problem", cell: (claim) => CLAIM_CATEGORY[claim.category] },
            {
              header: "Severity",
              cell: (claim) => <StatusBadge status={CLAIM_SEVERITY[claim.severity]} />,
            },
            { header: "Opened (EAT)", nowrap: true, cell: (claim) => formatDateTime(claim.opened_at) },
            {
              header: "Status",
              cell: (claim) => <StatusBadge status={CLAIM_STATUS[claim.status]} />,
            },
          ]}
        />
      </Card>
    </>
  );
}
