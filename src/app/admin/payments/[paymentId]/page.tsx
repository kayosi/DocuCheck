import { Download } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { DoneNotice } from "@/components/ui/done-notice";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import { CreditRecordForm } from "@/features/finance/components/credit-forms";
import {
  ConfirmRecordForm,
  DismissMismatchForm,
  ManualConfirmForm,
  RejectPaymentForm,
} from "@/features/finance/components/payment-review-forms";
import { recordDifferences } from "@/features/finance/matching";
import {
  getAdminPayment,
  getEvidenceDetails,
  getRecordByTransactionId,
  quoteRecordCredit,
} from "@/features/finance/queries";
import { ORDER_STATUS, orderReference } from "@/features/orders/status";
import { formatAmount } from "@/features/payments/format";
import { PAYMENT_STATUS } from "@/features/payments/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Payment" };

export default async function AdminPaymentPage({
  params,
  searchParams,
}: PageProps<"/admin/payments/[paymentId]">) {
  await requireRole("admin");
  const { paymentId } = await params;
  if (!uuidSchema.safeParse(paymentId).success) notFound();
  const payment = await getAdminPayment(paymentId);
  if (!payment?.orders) notFound();

  const [record, evidence, { done }] = await Promise.all([
    getRecordByTransactionId(payment.provider_transaction_id),
    payment.evidence_storage_path ? getEvidenceDetails(payment.id) : null,
    searchParams,
  ]);
  const used = Boolean(record?.provider_transaction_uses);
  const pending = payment.status === "pending";
  const openMismatch = payment.status === "mismatch" && !payment.payment_reviews && !used;
  const differences = record
    ? recordDifferences({ ...payment, orderedAt: payment.orders.created_at }, record)
    : [];
  const credit =
    openMismatch && record ? await quoteRecordCredit(record.id, payment.buyer_id) : null;
  const buyer = payment.buyer?.full_name || "Unnamed buyer";

  return (
    <div className="space-y-6">
      <Link href="/admin/payments" className="inline-block py-1 text-sm font-semibold underline">
        All payments
      </Link>
      <PageHeader
        title={`Payment for ${orderReference(payment.orders.order_number)}`}
        description={`From ${buyer}`}
      />
      <DoneNotice done={done} />

      <Card>
        <CardHeader title="What was asked" />
        <CardBody>
          <DetailList
            items={[
              {
                label: "Status",
                value: <StatusBadge status={PAYMENT_STATUS[payment.status]} />,
              },
              {
                label: "Transaction ID",
                value: <span className="break-all">{payment.provider_transaction_id}</span>,
              },
              {
                label: "Amount",
                value: formatAmount(payment.currency, payment.expected_amount),
              },
              {
                label: "Receiving account",
                value: <span className="break-all">{payment.expected_receiver}</span>,
              },
              { label: "Order placed", value: formatDateTime(payment.orders.created_at) },
              { label: "ID sent", value: formatDateTime(payment.created_at) },
              {
                label: "Order",
                value: (
                  <Link href={`/admin/orders/${payment.order_id}`} className="underline">
                    {ORDER_STATUS[payment.orders.status].label}, deadline{" "}
                    {formatDateTime(payment.orders.buyer_deadline_at)}
                  </Link>
                ),
              },
              {
                label: "Buyer",
                value: (
                  <Link href={`/admin/finance/credit/${payment.buyer_id}`} className="underline">
                    {buyer}: credit and history
                  </Link>
                ),
              },
              ...(payment.failure_reason
                ? [{ label: "Reason", value: payment.failure_reason }]
                : []),
              ...(payment.verified_at
                ? [
                    {
                      label: "Confirmed",
                      value: `${formatDateTime(payment.verified_at)}, ${
                        payment.verification_source === "provider_record"
                          ? "from the provider's record"
                          : "from details entered by an administrator"
                      }${payment.reviewer ? ` (${payment.reviewer.full_name || "administrator"})` : " (automatically)"}`,
                    },
                  ]
                : []),
              ...(payment.payment_reviews
                ? [{ label: "Closed without credit", value: payment.payment_reviews.note }]
                : []),
            ]}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Screenshot from the buyer"
          description="Supporting evidence only. Screenshots are easy to fake: confirm money from your own account."
        />
        <CardBody className="space-y-3">
          {payment.evidence_storage_path ? (
            <>
              {evidence && evidence.reusedElsewhere > 0 ? (
                <Alert tone="danger" title="This exact file was used before">
                  It is also attached to {evidence.reusedElsewhere} other payment
                  {evidence.reusedElsewhere === 1 ? "" : "s"}.
                </Alert>
              ) : null}
              {/* A plain link: prefetching would create download links nobody asked for. */}
              <a
                href={`/admin/payments/${payment.id}/evidence`}
                className={buttonStyles({ variant: "secondary" })}
              >
                <Download aria-hidden className="size-4" />
                Download screenshot
              </a>
              <p className="text-sm text-ink-muted">
                Uploaded by a buyer and not proven safe. Open it with care.
              </p>
            </>
          ) : (
            <p>None attached.</p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Record of the money" />
        <CardBody className="space-y-4">
          {record ? (
            <>
              <DetailList
                items={[
                  {
                    label: "Source",
                    value:
                      record.source === "provider_record"
                        ? "Fetched from Binance"
                        : "Entered by an administrator",
                  },
                  { label: "Amount", value: formatAmount(record.currency, record.amount) },
                  {
                    label: "Received by",
                    value: <span className="break-all">{record.receiver}</span>,
                  },
                  { label: "Paid at", value: formatDateTime(record.paid_at) },
                  ...(record.payer_name
                    ? [{ label: "Payer name", value: record.payer_name }]
                    : []),
                ]}
              />
              {used && payment.status !== "verified" ? (
                <Alert tone="warning" title="This money has already been used">
                  It paid another order or became credit.
                </Alert>
              ) : null}
              {!used && differences.length > 0 ? (
                <Alert tone="danger" title="Does not match what was asked">
                  Different: {differences.join(", ")}.
                </Alert>
              ) : null}
              {!used && differences.length === 0 && pending ? (
                <Alert tone="success" title="Every detail matches">
                  Amount, currency, receiving account and time agree.
                </Alert>
              ) : null}
              {pending && !used ? (
                <ConfirmRecordForm
                  paymentId={payment.id}
                  matches={differences.length === 0}
                />
              ) : null}
            </>
          ) : pending ? (
            <>
              <p>
                No record of this transaction is on file. Find it in your own account, then
                enter what you see.
              </p>
              <ManualConfirmForm
                paymentId={payment.id}
                expectedReceiver={payment.expected_receiver}
              />
            </>
          ) : (
            <p>No record of this transaction is on file.</p>
          )}
        </CardBody>
      </Card>

      {openMismatch && record ? (
        <Card>
          <CardHeader
            title="Resolve this mismatch"
            description="First make sure this money came from this buyer: anyone who knows a transaction ID can submit it. Credit can pay for an order, or be refunded in cash."
          />
          <CardBody className="space-y-8">
            {credit ? (
              <CreditRecordForm
                recordId={record.id}
                buyerId={payment.buyer_id}
                label={`Add ${formatKes(credit)} credit for ${buyer}`}
              />
            ) : (
              <p>This currency cannot be turned into credit. Return the money directly.</p>
            )}
            <DismissMismatchForm paymentId={payment.id} />
          </CardBody>
        </Card>
      ) : null}

      {pending ? (
        <Card>
          <CardHeader
            title="Reject"
            description="Use when no such money arrived. The buyer can send another ID."
          />
          <CardBody>
            <RejectPaymentForm paymentId={payment.id} />
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
