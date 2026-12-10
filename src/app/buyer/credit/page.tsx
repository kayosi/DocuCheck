import { randomUUID } from "node:crypto";

import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { getBuyerCreditBalance } from "@/features/payments/queries";
import { listPaymentMethods } from "@/features/pricing/queries";
import { TopupRequestForm } from "@/features/topups/components/buyer-form";
import { listMyTopups } from "@/features/topups/queries";
import { TOPUP_STATUS } from "@/features/topups/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Add credit" };

export default async function BuyerCreditPage() {
  const viewer = await requireRole("buyer");
  const [credit, methods, topups] = await Promise.all([
    getBuyerCreditBalance(viewer.id),
    listPaymentMethods(),
    listMyTopups(),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Add credit"
        description="Send a payment, then tell us the transaction ID. Credit is added after the administrator confirms the payment."
      />
      <SummaryStrip
        items={[{ label: "Website credit", value: formatKes(credit), hint: "Use it for orders and AI plans." }]}
      />

      <Card>
        <CardHeader title="Where to send money" description="Use only these accounts." />
        {methods.length === 0 ? (
          <EmptyState
            title="Payments are not set up yet"
            description="No payment account is available. Please check back soon."
          />
        ) : (
          <CardBody className="space-y-4">
            {methods.map((method) => (
              <div key={method.id}>
                <p className="font-semibold">
                  {method.name} ({method.currency})
                </p>
                <p className="break-all text-sm">{method.receiver}</p>
                {method.instructions ? (
                  <p className="text-sm text-ink-muted">{method.instructions}</p>
                ) : null}
              </div>
            ))}
          </CardBody>
        )}
      </Card>

      <Alert tone="info" title="How crediting works">
        <p>
          We compare your transaction ID with the payment we received. You are credited for the
          amount we actually received, which can differ from the amount you type here. A
          transaction ID can be used once.
        </p>
      </Alert>

      <Card>
        <CardHeader title="Request credit" description="Send the payment first, then fill this in." />
        <CardBody>
          <TopupRequestForm requestId={randomUUID()} />
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Your requests" />
        <DataTable
          caption="Credit requests"
          rows={topups}
          rowKey={(t) => t.id}
          empty={
            <EmptyState
              title="No requests yet"
              description="Requests you send appear here with their result."
            />
          }
          columns={[
            { header: "Sent", cell: (t) => formatDateTime(t.created_at) },
            { header: "You said", cell: (t) => `${t.claimed_amount} ${t.currency}` },
            { header: "Transaction ID", cell: (t) => <span className="break-all">{t.transaction_id}</span> },
            {
              header: "Result",
              cell: (t) => (
                <div className="space-y-1">
                  <StatusBadge status={TOPUP_STATUS[t.status as keyof typeof TOPUP_STATUS] ?? TOPUP_STATUS.pending} />
                  {t.credited_kes_cents ? <p className="text-sm">{formatKes(t.credited_kes_cents)} added</p> : null}
                  {t.decision_note ? <p className="text-sm text-ink-muted">{t.decision_note}</p> : null}
                </div>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
