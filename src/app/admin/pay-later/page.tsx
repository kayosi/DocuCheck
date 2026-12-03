import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { orderReference } from "@/features/orders/status";
import { ApproveButton, RevokeButton } from "@/features/pay-later/components/pay-later-forms";
import { listPayLaterAccounts, listUnpaidPayLater } from "@/features/pay-later/queries";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Pay later" };

const STATUS = {
  approved: { label: "Approved", tone: "success" },
  suspended: { label: "Suspended, payment late", tone: "danger" },
  revoked: { label: "Revoked", tone: "neutral" },
  none: { label: "Not approved", tone: "info" },
} as const;

export default async function AdminPayLaterPage() {
  await requireRole("admin");
  const [accounts, unpaid] = await Promise.all([listPayLaterAccounts(), listUnpaidPayLater()]);
  const overdue = unpaid.filter((o) => o.payment_due_at && new Date(o.payment_due_at) <= new Date());

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pay later"
        description="Only buyers who have paid for an order before can be approved. Up to five unpaid orders; payment is due one hour after delivery."
      />
      {overdue.length > 0 ? (
        <Alert tone="warning" title={`${overdue.length} unpaid order(s) are overdue`}>
          Buyers with overdue orders are suspended automatically. Contact them, or wait for the
          payment to be confirmed.
        </Alert>
      ) : null}

      <Card className="overflow-hidden">
        <CardHeader title="Buyers" description="Repeat buyers and anyone with a pay-later record." />
        <DataTable
          caption="Pay-later buyers"
          rows={accounts}
          rowKey={(a) => a.buyer_id}
          empty={
            <EmptyState
              title="No repeat buyers yet"
              description="A buyer appears here after one paid order."
            />
          }
          columns={[
            { header: "Buyer", cell: (a) => a.buyer_name || "Not named" },
            {
              header: "Status",
              cell: (a) => {
                const s = STATUS[a.status as keyof typeof STATUS] ?? STATUS.none;
                return (
                  <>
                    <Badge tone={s.tone}>{s.label}</Badge>
                    {a.status_reason ? <span className="block text-ink-muted">{a.status_reason}</span> : null}
                  </>
                );
              },
            },
            { header: "Paid orders", align: "right", cell: (a) => a.paid_orders },
            { header: "Unpaid", align: "right", cell: (a) => `${a.unpaid} of 5` },
            { header: "Overdue", align: "right", cell: (a) => a.overdue },
            { header: "Owed", align: "right", nowrap: true, cell: (a) => formatKes(a.outstanding_kes_cents) },
            {
              header: "Action",
              cell: (a) =>
                a.status === "approved" ? (
                  <RevokeButton buyerId={a.buyer_id} buyerName={a.buyer_name || "this buyer"} />
                ) : (
                  <ApproveButton
                    buyerId={a.buyer_id}
                    label={a.status === "none" ? "Approve" : "Approve again"}
                  />
                ),
            },
          ]}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Unpaid pay-later orders" description="Earliest payment due first." />
        <DataTable
          caption="Unpaid pay-later orders"
          rows={unpaid}
          rowKey={(o) => o.order_id}
          empty={<EmptyState title="Nothing unpaid" description="Every pay-later order is paid." />}
          columns={[
            { header: "Order", nowrap: true, cell: (o) => orderReference(o.order_number) },
            { header: "Buyer", cell: (o) => o.buyer_name || "Not named" },
            { header: "Owed", align: "right", nowrap: true, cell: (o) => formatKes(o.amount_kes_cents) },
            {
              header: "Payment due (EAT)",
              nowrap: true,
              cell: (o) =>
                o.payment_due_at ? formatDateTime(o.payment_due_at) : "After the reports are delivered",
            },
          ]}
        />
      </Card>
    </div>
  );
}
