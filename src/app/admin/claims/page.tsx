import Link from "next/link";

import { Card } from "@/components/ui/card";
import { DoneNotice } from "@/components/ui/done-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { listFlaggedChats } from "@/features/chat/queries";
import { listClaims } from "@/features/claims/queries";
import { CLAIM_CATEGORY, CLAIM_SEVERITY, CLAIM_STATUS } from "@/features/claims/status";
import { orderReference } from "@/features/orders/status";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Claims" };

const VIEWS = {
  needs_decision: "Needs a decision",
  waiting: "With the checker",
  closed: "Closed",
} as const;
type View = keyof typeof VIEWS;

const EMPTY: Record<View, string> = {
  needs_decision: "Nothing is waiting for your decision.",
  waiting: "No checker has a complaint to answer.",
  closed: "No claim has been closed yet.",
};

export default async function AdminClaimsPage({ searchParams }: PageProps<"/admin/claims">) {
  await requireRole("admin");
  const { view: raw, done } = await searchParams;
  const view: View = typeof raw === "string" && Object.hasOwn(VIEWS, raw) ? (raw as View) : "needs_decision";
  const [claims, flagged] = await Promise.all([listClaims(view), listFlaggedChats()]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Claims"
        description="Problems reported by buyers, and cases the system opened itself. Serious claims also reach you by email and Telegram."
      />
      <DoneNotice done={done} />
      <nav aria-label="Claim views">
        <ul className="flex flex-wrap gap-2">
          {(Object.keys(VIEWS) as View[]).map((key) => (
            <li key={key}>
              <Link
                href={`/admin/claims?view=${key}`}
                aria-current={view === key ? "page" : undefined}
                className={cn(
                  "flex min-h-11 items-center rounded-control border px-3 text-sm font-semibold",
                  view === key
                    ? "border-ink bg-ink text-white"
                    : "border-line-strong bg-surface hover:bg-subtle",
                )}
              >
                {VIEWS[key]}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <Card className="overflow-hidden">
        <DataTable
          caption={VIEWS[view]}
          rows={claims}
          rowKey={(claim) => claim.id}
          empty={<EmptyState title="Nothing here" description={EMPTY[view]} />}
          columns={[
            {
              header: "Claim",
              cell: (claim) => (
                <Link href={`/admin/claims/${claim.id}`} className="font-semibold underline">
                  {CLAIM_CATEGORY[claim.category]}
                </Link>
              ),
            },
            {
              header: "Order",
              nowrap: true,
              cell: (claim) => (claim.orders ? orderReference(claim.orders.order_number) : "None"),
            },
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

      <section aria-labelledby="flagged" className="space-y-3">
        <h2 id="flagged" className="text-lg font-semibold">
          Chats with blocked or flagged messages
        </h2>
        <Card className="overflow-hidden">
          <DataTable
            caption="Chats to review, last 7 days"
            rows={flagged}
            rowKey={(chat) => chat.order_id}
            empty={
              <EmptyState
                title="Nothing to review"
                description="Conversations where someone tried to share contact details appear here."
              />
            }
            columns={[
              {
                header: "Order",
                nowrap: true,
                cell: (chat) => (
                  <Link href={`/admin/chats/${chat.order_id}`} className="font-semibold underline">
                    {orderReference(chat.order_number)}
                  </Link>
                ),
              },
              { header: "Blocked", cell: (chat) => String(chat.blocked_count) },
              { header: "Flagged", cell: (chat) => String(chat.flagged_count) },
              { header: "Last (EAT)", nowrap: true, cell: (chat) => formatDateTime(chat.last_at) },
            ]}
          />
        </Card>
      </section>
    </div>
  );
}
