import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { listSellerApplications, listSellers } from "@/features/sellers/queries";
import { APPLICATION_STATUS, SELLER_STATUS } from "@/features/sellers/status";
import { formatDateTime, formatMinutes } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sellers" };

export default async function AdminSellersPage() {
  await requireRole("admin");
  const [applications, sellers] = await Promise.all([listSellerApplications(), listSellers()]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Sellers"
        description="Applications and approved checkers. Review actions are not available yet."
      />
      <Card className="overflow-hidden">
        <CardHeader title="Applications" />
        <DataTable
          caption="Seller applications"
          rows={applications}
          rowKey={(application) => application.id}
          empty={
            <EmptyState
              title="No applications yet"
              description="New seller applications will appear here for review."
            />
          }
          columns={[
            { header: "Applicant", cell: (row) => row.applicant?.full_name || "Unnamed" },
            { header: "Phone", nowrap: true, cell: (row) => row.phone },
            { header: "Applied (EAT)", nowrap: true, cell: (row) => formatDateTime(row.created_at) },
            {
              header: "Status",
              cell: (row) => <StatusBadge status={APPLICATION_STATUS[row.status]} />,
            },
          ]}
        />
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Checkers" />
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
            { header: "Checker", cell: (row) => row.account?.full_name || "Unnamed" },
            {
              header: "Delivery time",
              cell: (row) =>
                row.delivery_minutes ? formatMinutes(row.delivery_minutes) : "Not set",
            },
            { header: "Approved (EAT)", nowrap: true, cell: (row) => formatDateTime(row.approved_at) },
            { header: "Status", cell: (row) => <StatusBadge status={SELLER_STATUS[row.status]} /> },
          ]}
        />
      </Card>
    </div>
  );
}
