import Link from "next/link";

import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { HomeworkStatusBadge } from "@/features/homework/components/status-badge";
import { adminHomeworkList } from "@/features/homework/queries";
import { formatAmount } from "@/features/homework/rules";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Homework help" };

export default async function AdminHomeworkPage() {
  await requireRole("admin");
  const rows = await adminHomeworkList();
  return (
    <div className="space-y-6">
      <AutoRefresh seconds={15} />
      <PageHeader
        title="Homework help"
        description="Requests from clients. Ones waiting for your reply are listed first."
      />
      <Card className="overflow-hidden">
        <DataTable
          caption="Homework requests"
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No requests yet" description="Client requests appear here." />}
          columns={[
            {
              header: "Client",
              cell: (r) => (
                <Link href={`/admin/homework/${r.id}`} className="font-semibold underline">
                  {r.buyer_name}
                </Link>
              ),
            },
            { header: "Notes", cell: (r) => r.notes ?? "" },
            { header: "Needed by (EAT)", nowrap: true, cell: (r) => formatDateTime(r.due_at) },
            {
              header: "Price",
              cell: (r) =>
                r.agreed_cents
                  ? formatAmount(r.agreed_cents, r.currency)
                  : r.latest_offer_cents
                    ? `Offer ${formatAmount(r.latest_offer_cents, r.currency)}`
                    : "No price yet",
            },
            {
              header: "State",
              cell: (r) => (
                <span className="flex flex-wrap gap-1">
                  <HomeworkStatusBadge status={r.status} />
                  {(r.status === "open" || r.status === "agreed") && r.awaiting_reply_from === "admin" ? (
                    <Badge tone="warning">Needs reply</Badge>
                  ) : null}
                </span>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
