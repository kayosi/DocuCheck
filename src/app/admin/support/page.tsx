import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { listConversations } from "@/features/support/queries";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Live chat" };

export default async function AdminSupportPage() {
  await requireRole("admin");
  const rows = await listConversations();
  return (
    <div className="space-y-6">
      <AutoRefresh seconds={15} />
      <PageHeader
        title="Live chat"
        description="Messages from the Contact us page. Chats waiting for a reply are listed first."
      />
      <Card className="overflow-hidden">
        <DataTable
          caption="Live chats"
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyState title="No chats yet" description="Chats started on the Contact us page appear here." />}
          columns={[
            {
              header: "Who",
              cell: (r) => (
                <Link href={`/admin/support/${r.id}`} className="font-semibold underline">
                  {r.display_name}
                </Link>
              ),
            },
            { header: "Account", cell: (r) => (r.is_account ? "Signed in" : "Visitor") },
            { header: "Last message", cell: (r) => r.last_body ?? "" },
            { header: "When (EAT)", nowrap: true, cell: (r) => formatDateTime(r.last_message_at) },
            {
              header: "State",
              cell: (r) =>
                r.status === "closed" ? (
                  <Badge tone="neutral">Closed</Badge>
                ) : r.awaiting_reply ? (
                  <Badge tone="warning">Needs reply</Badge>
                ) : (
                  <Badge tone="success">Answered</Badge>
                ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
