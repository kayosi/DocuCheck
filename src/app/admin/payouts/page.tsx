import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { RecordPayout } from "@/features/payouts/components/payout-form";
import { PAYOUT_METHODS } from "@/features/payouts/schemas";
import { listPayouts, listSellerBalances } from "@/features/payouts/queries";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Payouts" };

export default async function AdminPayoutsPage() {
  await requireRole("admin");
  const [balances, payouts] = await Promise.all([listSellerBalances(), listPayouts()]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Checker payouts"
        description="Checkers earn their agreed amount when an order completes, whether or not the buyer has paid. Earnings held for a claim cannot be paid out."
      />
      <Card className="overflow-hidden">
        <CardHeader title="Balances" />
        <DataTable
          caption="Checker balances"
          rows={balances}
          rowKey={(b) => b.seller_id}
          empty={<EmptyState title="No checkers yet" description="Approved checkers appear here." />}
          columns={[
            { header: "Checker", cell: (b) => b.seller_name || "Not named" },
            { header: "Payable", align: "right", nowrap: true, cell: (b) => formatKes(b.payable_kes_cents) },
            { header: "On hold", align: "right", nowrap: true, cell: (b) => formatKes(b.held_kes_cents) },
            { header: "Paid so far", align: "right", nowrap: true, cell: (b) => formatKes(b.paid_kes_cents) },
            {
              header: "Last payout (EAT)",
              nowrap: true,
              cell: (b) => (b.last_payout_at ? formatDateTime(b.last_payout_at) : "None yet"),
            },
            {
              header: "Action",
              cell: (b) =>
                b.payable_kes_cents > 0 ? (
                  <RecordPayout
                    sellerId={b.seller_id}
                    sellerName={b.seller_name || "this checker"}
                    payableCents={b.payable_kes_cents}
                  />
                ) : (
                  <span className="text-ink-muted">Nothing payable</span>
                ),
            },
          ]}
        />
      </Card>
      <Card className="overflow-hidden">
        <CardHeader title="Payout history" description="Newest first. Entries are never edited or deleted." />
        <DataTable
          caption="Payout history"
          rows={payouts}
          rowKey={(p) => p.id}
          empty={<EmptyState title="No payouts yet" description="Recorded payouts appear here." />}
          columns={[
            { header: "Paid (EAT)", nowrap: true, cell: (p) => formatDateTime(p.paid_at) },
            { header: "Checker", cell: (p) => p.seller_name || "Not named" },
            { header: "Amount", align: "right", nowrap: true, cell: (p) => formatKes(p.amount_kes_cents) },
            {
              header: "Method",
              cell: (p) => PAYOUT_METHODS[p.method as keyof typeof PAYOUT_METHODS] ?? p.method,
            },
            { header: "Reference", cell: (p) => <span className="break-all">{p.external_reference}</span> },
          ]}
        />
      </Card>
    </div>
  );
}
