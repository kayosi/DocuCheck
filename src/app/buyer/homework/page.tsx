import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { HomeworkStatusBadge } from "@/features/homework/components/status-badge";
import { buyerHomeworkList } from "@/features/homework/queries";
import { formatAmount } from "@/features/homework/rules";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Homework help" };

export default async function BuyerHomeworkPage() {
  await requireRole("buyer");
  const rows = await buyerHomeworkList();
  return (
    <>
      <PageHeader
        title="Homework help"
        description="Send your homework, agree a price with our team and pay when you are happy."
        action={
          <Link href="/buyer/homework/new" className={buttonStyles()}>
            New request
          </Link>
        }
      />
      <Card className="overflow-hidden">
        <DataTable
          caption="Your homework requests"
          rows={rows}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              title="No requests yet"
              description="Send your first request. It takes about a minute."
              action={
                <Link href="/buyer/homework/new" className={buttonStyles()}>
                  New request
                </Link>
              }
            />
          }
          columns={[
            {
              header: "Request",
              cell: (r) => (
                <Link href={`/buyer/homework/${r.id}`} className="font-semibold underline">
                  {r.notes?.trim() ? r.notes : "Open request"}
                </Link>
              ),
            },
            { header: "Needed by", nowrap: true, cell: (r) => formatDateTime(r.due_at) },
            {
              header: "Price",
              cell: (r) => (r.agreed_cents ? formatAmount(r.agreed_cents, r.currency) : "Not agreed"),
            },
            { header: "Status", cell: (r) => <HomeworkStatusBadge status={r.status} /> },
          ]}
        />
      </Card>
    </>
  );
}
