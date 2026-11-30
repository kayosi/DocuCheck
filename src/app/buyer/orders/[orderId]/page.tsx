import { Download } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Countdown } from "@/components/ui/countdown";
import { DetailList } from "@/components/ui/detail-list";
import { DoneNotice } from "@/components/ui/done-notice";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import { REPORT_KIND_LABELS, REPORT_KINDS } from "@/features/catalog/reports";
import { listBuyerDocuments } from "@/features/documents/queries";
import { formatBytes } from "@/features/documents/rules";
import { SCAN_STATUS } from "@/features/documents/status";
import { CancelOrder } from "@/features/orders/components/cancel-order";
import { getBuyerOrder, getOrderTimeline } from "@/features/orders/queries";
import { canBuyerCancel, isPastDeadline, owedCents } from "@/features/orders/rules";
import {
  DEADLINE_RUNNING,
  ORDER_STATUS,
  orderReference,
  timelineLabel,
} from "@/features/orders/status";
import { PaymentHistory } from "@/features/payments/components/payment-history";
import { PaymentPanel } from "@/features/payments/components/payment-panel";
import {
  getBuyerCreditBalance,
  listBuyerPayments,
  listPaymentRequests,
} from "@/features/payments/queries";
import { paymentConfig } from "@/features/payments/verification.server";
import { formatRate, formatTurnaround } from "@/features/pricing/rules";
import { formatDateTime } from "@/lib/dates";
import { formatKes, formatUsdt } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Order" };

export default async function BuyerOrderPage({
  params,
  searchParams,
}: PageProps<"/buyer/orders/[orderId]">) {
  const viewer = await requireRole("buyer");
  const { orderId } = await params;
  if (!uuidSchema.safeParse(orderId).success) notFound();
  const order = await getBuyerOrder(viewer.id, orderId);
  // The same answer for a missing order and someone else's.
  if (!order) notFound();

  const owed = owedCents(order);
  const [documents, timeline, payments, requests, creditCents, { done }] = await Promise.all([
    listBuyerDocuments(viewer.id, order.id),
    getOrderTimeline(order.id),
    listBuyerPayments(viewer.id, order.id),
    owed > 0 ? listPaymentRequests(viewer.id, order.id) : [],
    owed > 0 ? getBuyerCreditBalance(viewer.id) : 0,
    searchParams,
  ]);
  const pending = payments.find((payment) => payment.status === "pending");

  const reference = orderReference(order.order_number);
  const charge = order.order_charges;
  const running = DEADLINE_RUNNING.includes(order.status);
  const overdue = running && isPastDeadline(order.buyer_deadline_at);
  const required = REPORT_KINDS.filter(
    (kind) =>
      order.service_types?.required_report_kinds.includes(kind) ||
      (kind === "screenshot" && order.requires_screenshot),
  );

  return (
    <div className="space-y-6">
      <Link href="/buyer/orders" className="inline-block py-1 text-sm font-semibold underline">
        All orders
      </Link>
      <PageHeader
        title={`Order ${reference}`}
        description={order.service_types?.name ?? "Check type unavailable"}
      />
      <DoneNotice done={done} />

      <Card>
        <CardBody className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <StatusBadge status={ORDER_STATUS[order.status]} />
            {order.status === "cancelled" ? (
              <p>
                {order.cancellation_reason}
                {order.cancelled_at ? ` on ${formatDateTime(order.cancelled_at)}` : ""}.
              </p>
            ) : (
              <p>Due {formatDateTime(order.buyer_deadline_at)} (EAT)</p>
            )}
          </div>
          {running ? (
            <p className="text-2xl font-semibold">
              <Countdown until={order.buyer_deadline_at} refreshOnEnd />
            </p>
          ) : null}
        </CardBody>
      </Card>

      {order.status === "awaiting_payment" && overdue && !pending ? (
        <Alert tone="warning" title="The deadline passed before payment was confirmed">
          Do not send money for this order. If you have not paid, cancel it and place a new
          one.
        </Alert>
      ) : null}
      {owed > 0 ? (
        <PaymentPanel
          orderId={order.id}
          reference={reference}
          outstandingCents={owed}
          creditCents={creditCents}
          requests={requests}
          pending={pending}
          automatic={
            pending?.provider === "binance_pay" && paymentConfig().mode === "automatic"
          }
          pastDeadline={overdue}
          unresolvedMismatch={
            payments[0]?.status === "mismatch" &&
            creditCents === 0 &&
            charge?.credit_applied_kes_cents === 0
          }
        />
      ) : null}
      {payments.length > 0 ? (
        <Card className="overflow-hidden">
          <CardHeader title="Payments" />
          <PaymentHistory payments={payments} />
        </Card>
      ) : null}

      <Card>
        <CardHeader title="Document" />
        {documents.length === 0 ? (
          <CardBody>
            <p>This document is no longer stored.</p>
          </CardBody>
        ) : (
          <ul className="divide-y divide-line">
            {documents.map((document) => (
              <li
                key={document.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6"
              >
                <div className="min-w-0">
                  <p className="font-semibold break-all">{document.original_filename}</p>
                  <p className="mt-1 text-sm text-ink-muted">
                    {formatBytes(document.size_bytes)}, uploaded{" "}
                    {formatDateTime(document.created_at)}
                  </p>
                  <p className="mt-2">
                    <StatusBadge status={SCAN_STATUS[document.scan_status]} />
                  </p>
                </div>
                {document.scan_status !== "infected" ? (
                  // A plain link: prefetching would create download links nobody asked for.
                  <a
                    href={`/buyer/orders/${order.id}/documents/${document.id}`}
                    className={buttonStyles({ variant: "secondary" })}
                  >
                    <Download aria-hidden className="size-4" />
                    Download
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Order details" />
        <CardBody>
          <DetailList
            items={[
              { label: "Placed", value: formatDateTime(order.created_at) },
              ...(order.turnaround_minutes
                ? [
                    {
                      label: "Delivery time",
                      value: formatTurnaround(order.turnaround_minutes),
                    },
                  ]
                : []),
              {
                label: "Required reports",
                value: required.map((kind) => REPORT_KIND_LABELS[kind]).join(", "),
              },
              ...(order.evidence_note
                ? [{ label: "Evidence instructions", value: order.evidence_note }]
                : []),
              ...(charge
                ? [
                    { label: "Price", value: formatKes(charge.price_kes_cents) },
                    {
                      label: "In USDT",
                      value: `${formatUsdt(charge.price_usdt)} at KES ${formatRate(charge.kes_per_usdt)} per USDT`,
                    },
                    ...(charge.credit_applied_kes_cents > 0
                      ? [
                          {
                            label: "Credit used",
                            value: formatKes(charge.credit_applied_kes_cents),
                          },
                        ]
                      : []),
                    ...(charge.voided_at
                      ? [{ label: "Charge", value: "Cancelled. Nothing is owed." }]
                      : []),
                  ]
                : []),
            ]}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="History" />
        <CardBody>
          <ol className="space-y-3">
            {timeline.map((event, index) => (
              <li
                key={`${event.created_at}-${index}`}
                className="flex flex-wrap justify-between gap-x-4"
              >
                <span className="font-semibold">
                  {timelineLabel(event.to_status, index === 0)}
                </span>
                <time dateTime={event.created_at} className="text-sm text-ink-muted">
                  {formatDateTime(event.created_at)}
                </time>
              </li>
            ))}
          </ol>
        </CardBody>
      </Card>

      {canBuyerCancel(order) ? (
        <Card>
          <CardHeader
            title="Cancel this order"
            description="You can cancel while no payment is being checked. Credit used on this order comes back to you."
          />
          <CardBody>
            <CancelOrder orderId={order.id} reference={reference} />
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
