import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import {
  FulfilTopupForm,
  ReceiptTopupForm,
  RejectTopupForm,
} from "@/features/topups/components/admin-forms";
import { listTopups, type TopupFilter } from "@/features/topups/queries";
import { TOPUP_STATUS } from "@/features/topups/status";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Top-ups" };

const FILTERS: { value: TopupFilter; label: string }[] = [
  { value: "pending", label: "Waiting" },
  { value: "credited", label: "Credited" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];

export default async function AdminTopupsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; done?: string }>;
}) {
  await requireRole("admin");
  const { status, done } = await searchParams;
  const filter = FILTERS.find((f) => f.value === status)?.value ?? "pending";
  const rows = await listTopups(filter);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Credit top-ups"
        description="Buyers who say they sent money. Credit is based on the payment record, never on the amount the buyer typed."
      />
      {done === "credited" ? <Alert tone="success" title="Credit added">
          The buyer has been told.
        </Alert> : null}
      {done === "rejected" ? <Alert tone="info" title="Request rejected">
          The buyer can see your reason and may submit again.
        </Alert> : null}
      <Alert tone="warning" title="Check before you credit">
        Compare the transaction ID, amount, currency, receiving account and time with your payment
        account. Compare the payer with the buyer. A screenshot is not proof.
      </Alert>
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/admin/topups?status=${f.value}`}
            className={buttonStyles({ variant: f.value === filter ? "primary" : "secondary", size: "sm" })}
          >
            {f.label}
          </Link>
        ))}
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState title="Nothing here" description="No requests match this filter." />
        </Card>
      ) : (
        rows.map((r) => (
          <Card key={r.id}>
            <CardHeader
              title={`${r.buyer_name || "Unnamed buyer"} · ${r.claimed_amount} ${r.currency}`}
              description={`${r.buyer_email} · sent ${formatDateTime(r.created_at)}`}
              action={<StatusBadge status={TOPUP_STATUS[r.status as keyof typeof TOPUP_STATUS] ?? TOPUP_STATUS.pending} />}
            />
            <CardBody className="space-y-4">
              <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-ink-muted">Transaction ID</dt>
                  <dd className="break-all font-medium">{r.transaction_id}</dd>
                </div>
                <div>
                  <dt className="text-ink-muted">Paid from (buyer says)</dt>
                  <dd>{r.payer_note || "Not given"}</dd>
                </div>
              </dl>

              {r.record_id ? (
                <div className="rounded-md border border-line p-3 text-sm">
                  <p className="font-semibold">Payment record found</p>
                  <p>
                    {r.record_amount} {r.record_currency} to {r.record_receiver}, paid{" "}
                    {formatDateTime(r.record_paid_at!)}
                    {r.record_payer ? `, payer ${r.record_payer}` : ""}
                  </p>
                  {r.record_used ? <Badge tone="danger">Already used</Badge> : null}
                  {r.record_currency !== r.currency ||
                  Number(r.record_amount) !== Number(r.claimed_amount) ? (
                    <p className="mt-1 text-warning">
                      The record differs from what the buyer said. Credit uses the record.
                    </p>
                  ) : null}
                </div>
              ) : r.status === "pending" ? (
                <p className="text-sm text-ink-muted">
                  No payment record has this ID yet. If you can see the money in your payment
                  account, record it below.
                </p>
              ) : null}

              {r.decision_note ? <p className="text-sm">Note: {r.decision_note}</p> : null}

              {r.status === "pending" ? (
                <div className="grid gap-6 lg:grid-cols-2">
                  {r.record_id && !r.record_used ? (
                    <FulfilTopupForm topupId={r.id} label="Add credit from this record" />
                  ) : null}
                  {!r.record_id ? (
                    <details>
                      <summary className="cursor-pointer text-sm font-medium">
                        Record the receipt I can see and add credit
                      </summary>
                      <div className="pt-3">
                        <ReceiptTopupForm topupId={r.id} />
                      </div>
                    </details>
                  ) : null}
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">Reject</summary>
                    <div className="pt-3">
                      <RejectTopupForm topupId={r.id} />
                    </div>
                  </details>
                </div>
              ) : null}
            </CardBody>
          </Card>
        ))
      )}
    </div>
  );
}
