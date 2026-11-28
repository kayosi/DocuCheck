import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { listAuditLogs } from "@/features/audit/queries";
import { requireRole } from "@/features/auth/session";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Audit log" };

export default async function AdminAuditPage() {
  await requireRole("admin");
  const entries = await listAuditLogs();

  return (
    <>
      <PageHeader
        title="Audit log"
        description="The 100 most recent sensitive changes. Entries cannot be edited or removed."
      />
      <Card className="overflow-hidden">
        <DataTable
          caption="Audit log"
          rows={entries}
          rowKey={(entry) => entry.id}
          empty={
            <EmptyState
              title="Nothing recorded yet"
              description="Approvals, price changes, payments, credit, claims and payouts are recorded here."
            />
          }
          columns={[
            { header: "Time (EAT)", nowrap: true, cell: (entry) => formatDateTime(entry.created_at) },
            { header: "Action", cell: (entry) => entry.action },
            {
              header: "Record",
              cell: (entry) => <span className="break-all">{entry.entity_id}</span>,
            },
            {
              header: "By",
              cell: (entry) =>
                entry.actor ? entry.actor.full_name || "Unnamed" : "System",
            },
          ]}
        />
      </Card>
    </>
  );
}
