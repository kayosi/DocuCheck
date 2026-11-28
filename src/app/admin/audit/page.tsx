import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { AuditTable } from "@/features/audit/components/audit-table";
import { listAuditLogs } from "@/features/audit/queries";
import { requireRole } from "@/features/auth/session";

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
        <AuditTable entries={entries} />
      </Card>
    </>
  );
}
