import Link from "next/link";

import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { textLinkStyles } from "@/features/auth/components/auth-card";
import { ApplicationsTable } from "@/features/sellers/components/applications-table";
import { listApplications, listPendingRates, listSellers } from "@/features/sellers/queries";
import { SELLER_STATUS } from "@/features/sellers/status";
import { formatDateTime, formatMinutes } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sellers" };

export default async function AdminSellersPage() {
  await requireRole("admin");
  const [pending, rates, sellers, closed] = await Promise.all([
    listApplications("pending"),
    listPendingRates(),
    listSellers(),
    listApplications("closed"),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader title="Sellers" description="Applications, rates and approved checkers." />

      <Card className="overflow-hidden">
        <CardHeader title="Applications to review" description="Oldest first." />
        <ApplicationsTable
          caption="Applications to review"
          applications={pending}
          empty={
            <EmptyState
              title="Nothing to review"
              description="New seller applications appear here."
            />
          }
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Rates to approve" description="From approved checkers, oldest first." />
        <DataTable
          caption="Rates to approve"
          rows={rates}
          rowKey={(rate) => rate.id}
          empty={
            <EmptyState
              title="No rates waiting"
              description="Proposed rates from checkers appear here."
            />
          }
          columns={[
            {
              header: "Checker",
              cell: (rate) => (
                <Link href={`/admin/sellers/${rate.seller_id}`} className={textLinkStyles}>
                  {rate.seller.full_name || "Unnamed"}
                </Link>
              ),
            },
            { header: "Check", cell: (rate) => rate.service?.name ?? "Unavailable" },
            {
              header: "Proposed rate",
              nowrap: true,
              align: "right",
              cell: (rate) => formatKes(rate.rate_kes_cents),
            },
            {
              header: "Proposed (EAT)",
              nowrap: true,
              cell: (rate) => formatDateTime(rate.created_at),
            },
          ]}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Checkers" description="The 200 most recently approved." />
        <DataTable
          caption="Checkers"
          rows={sellers}
          rowKey={(seller) => seller.user_id}
          empty={
            <EmptyState
              title="No approved checkers yet"
              description="Checkers appear here after their applications are approved."
            />
          }
          columns={[
            {
              header: "Checker",
              cell: (row) => (
                <Link href={`/admin/sellers/${row.user_id}`} className={textLinkStyles}>
                  {row.account?.full_name || "Unnamed"}
                </Link>
              ),
            },
            {
              header: "Delivery time",
              cell: (row) =>
                row.delivery_minutes ? formatMinutes(row.delivery_minutes) : "Not set",
            },
            {
              header: "Approved (EAT)",
              nowrap: true,
              cell: (row) => formatDateTime(row.approved_at),
            },
            { header: "Status", cell: (row) => <StatusBadge status={SELLER_STATUS[row.status]} /> },
          ]}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Closed applications" description="The 20 most recent." />
        <ApplicationsTable
          caption="Closed applications"
          applications={closed}
          empty={
            <EmptyState
              title="None yet"
              description="Approved, rejected and withdrawn applications appear here."
            />
          }
        />
      </Card>
    </div>
  );
}
