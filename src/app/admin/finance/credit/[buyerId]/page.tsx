import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { DoneNotice } from "@/components/ui/done-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import {
  AdjustCreditForm,
  CashRefundForm,
  CreditRecordForm,
  ReceiptForm,
} from "@/features/finance/components/credit-forms";
import {
  getBuyerName,
  getCreditNotes,
  getRecordByTransactionId,
  quoteRecordCredit,
} from "@/features/finance/queries";
import { orderReference } from "@/features/orders/status";
import { PaymentHistory } from "@/features/payments/components/payment-history";
import { formatAmount } from "@/features/payments/format";
import {
  getBuyerCreditBalance,
  HISTORY_LIMIT,
  listBuyerPayments,
  listCreditEntries,
} from "@/features/payments/queries";
import { REFUND_METHODS, type RefundMethod } from "@/features/payments/rules";
import { transactionIdSchema } from "@/features/payments/schemas";
import { CREDIT_ENTRY_LABELS } from "@/features/payments/status";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Buyer credit" };

export default async function AdminBuyerCreditPage({
  params,
  searchParams,
}: PageProps<"/admin/finance/credit/[buyerId]">) {
  await requireRole("admin");
  const { buyerId } = await params;
  if (!uuidSchema.safeParse(buyerId).success) notFound();
  const buyer = await getBuyerName(buyerId);
  if (!buyer) notFound();

  const { done, transaction } = await searchParams;
  const asked = typeof transaction === "string" ? transaction.trim() : "";
  const parsed = asked ? transactionIdSchema.safeParse(asked) : null;
  const [balance, entries, notes, payments, record] = await Promise.all([
    getBuyerCreditBalance(buyerId),
    listCreditEntries(buyerId),
    getCreditNotes(buyerId),
    listBuyerPayments(buyerId),
    parsed?.success ? getRecordByTransactionId(parsed.data) : null,
  ]);
  const used = Boolean(record?.provider_transaction_uses);
  const quote = record && !used ? await quoteRecordCredit(record.id, buyerId) : null;
  const name = buyer.full_name || "Unnamed buyer";

  return (
    <div className="space-y-6">
      <Link
        href="/admin/finance/credit"
        className="inline-block py-1 text-sm font-semibold underline"
      >
        All buyers
      </Link>
      <PageHeader title={name} description="Credit, payments and refunds." />
      <DoneNotice done={done} />
      <SummaryStrip items={[{ label: "Website credit", value: formatKes(balance) }]} />

      <Card className="overflow-hidden">
        <CardHeader
          title="Credit history"
          description={`The ${HISTORY_LIMIT} most recent entries.`}
        />
        <DataTable
          caption="Credit history"
          rows={entries}
          rowKey={(entry) => entry.id}
          empty={
            <EmptyState title="No credit entries" description="Nothing has been recorded." />
          }
          columns={[
            { header: "Date (EAT)", nowrap: true, cell: (e) => formatDateTime(e.created_at) },
            {
              header: "What happened",
              cell: (e) => (
                <>
                  {CREDIT_ENTRY_LABELS[e.entry_type]}
                  {e.entry_type === "cash_refund" ? (
                    <span className="block break-all text-ink-muted">
                      {REFUND_METHODS[e.refund_method as RefundMethod] ?? "Sent"}, reference{" "}
                      {e.external_reference}
                    </span>
                  ) : null}
                  {notes.has(e.id) ? (
                    <span className="block text-ink-muted">{notes.get(e.id)}</span>
                  ) : null}
                </>
              ),
            },
            {
              header: "Order",
              nowrap: true,
              cell: (e) =>
                e.order_id && e.orders ? (
                  <Link href={`/admin/orders/${e.order_id}`} className="font-semibold underline">
                    {orderReference(e.orders.order_number)}
                  </Link>
                ) : (
                  "None"
                ),
            },
            {
              header: "Amount",
              align: "right",
              nowrap: true,
              cell: (e) =>
                `${e.amount_kes_cents > 0 ? "+" : ""}${formatKes(e.amount_kes_cents)}`,
            },
          ]}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Payment history" />
        <PaymentHistory payments={payments} showOrder forAdmin />
      </Card>

      <Card>
        <CardHeader
          title="Record a cash refund"
          description="Send the money first, then record it here. It comes out of the buyer's credit."
        />
        <CardBody>
          {balance > 0 ? (
            <CashRefundForm buyerId={buyerId} requestId={crypto.randomUUID()} />
          ) : (
            <p>
              This buyer has no credit to refund. To refund money on an open order, cancel the
              order first.
            </p>
          )}
        </CardBody>
      </Card>

      <Card id="record" className="scroll-mt-20">
        <CardHeader
          title="Credit money already on record"
          description="For a payment this buyer made that no order accepted."
        />
        <CardBody className="space-y-4">
          <form
            method="get"
            action={`/admin/finance/credit/${buyerId}#record`}
            className="flex max-w-lg flex-col gap-3 sm:flex-row sm:items-end"
          >
            <div className="grow">
              <TextField
                key={asked}
                label="Transaction ID on record"
                name="transaction"
                maxLength={128}
                autoComplete="off"
                defaultValue={asked}
                errors={
                  parsed && !parsed.success ? parsed.error.issues.map((i) => i.message) : undefined
                }
              />
            </div>
            <Button type="submit" variant="secondary">
              Look up
            </Button>
          </form>
          {parsed?.success && !record ? (
            <p role="status">
              No record has this ID. If you can see the money in your account, record it below.
            </p>
          ) : null}
          {record ? (
            <div className="space-y-4">
              <DetailList
                items={[
                  {
                    label: "Transaction ID",
                    value: <span className="break-all">{record.transaction_id}</span>,
                  },
                  { label: "Amount", value: formatAmount(record.currency, record.amount) },
                  { label: "Received by", value: record.receiver },
                  { label: "Paid at", value: formatDateTime(record.paid_at) },
                  ...(record.payer_name
                    ? [{ label: "Payer name", value: record.payer_name }]
                    : []),
                ]}
              />
              {used ? (
                <Alert tone="warning" title="This money has already been used">
                  It paid an order or became credit, so it cannot be added again.
                </Alert>
              ) : quote ? (
                <CreditRecordForm
                  key={record.id}
                  recordId={record.id}
                  buyerId={buyerId}
                  label={`Add ${formatKes(quote)} credit for ${name}`}
                />
              ) : (
                <p>This currency cannot be turned into credit. Return the money directly.</p>
              )}
            </div>
          ) : null}
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Record money you received"
          description="For a payment that is not on record yet. Copy the details from your own account. It becomes this buyer's credit."
        />
        <CardBody>
          <ReceiptForm buyerId={buyerId} />
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Adjust credit"
          description="For corrections and goodwill. No money changes hands."
        />
        <CardBody>
          <AdjustCreditForm buyerId={buyerId} requestId={crypto.randomUUID()} />
        </CardBody>
      </Card>
    </div>
  );
}
