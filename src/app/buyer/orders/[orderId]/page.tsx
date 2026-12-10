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
import { ChatView } from "@/features/chat/components/chat-view";
import {
  AcceptCorrection,
  RejectCorrection,
  ReportProblemForm,
  WithdrawReport,
} from "@/features/claims/components/claim-forms";
import { listBuyerClaims } from "@/features/claims/queries";
import { CLAIM_CATEGORY, CLAIM_STATUS } from "@/features/claims/status";
import { listBuyerReports } from "@/features/reports/queries";
import { REPORT_KIND_LABEL } from "@/features/reports/rules";
import { AutoRefresh } from "@/components/ui/auto-refresh";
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
import { PayLaterCard } from "@/features/pay-later/components/pay-later-card";
import { getBuyerPayLater, getPayLaterRequestState } from "@/features/pay-later/queries";
import { PaymentHistory } from "@/features/payments/components/payment-history";
import { PaymentPanel } from "@/features/payments/components/payment-panel";
import {
  getBuyerCreditBalance,
  listBuyerPayments,
  listPaymentRequests,
} from "@/features/payments/queries";
import { paymentConfig } from "@/features/payments/verification.server";
import { formatRate, formatTurnaround } from "@/features/pricing/rules";
import { formatDateTime, isFuture } from "@/lib/dates";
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
  const delivered = order.status === "delivered" || order.status === "completed";
  const [documents, timeline, payments, requests, creditCents, { done }, reports, claims, payLater, payLaterRequest] = await Promise.all([
    listBuyerDocuments(viewer.id, order.id),
    getOrderTimeline(order.id),
    listBuyerPayments(viewer.id, order.id),
    owed > 0 ? listPaymentRequests(viewer.id, order.id) : [],
    owed > 0 ? getBuyerCreditBalance(viewer.id) : 0,
    searchParams,
    delivered ? listBuyerReports(order.id) : [],
    listBuyerClaims(order.id),
    order.status === "awaiting_payment" ? getBuyerPayLater() : null,
    order.status === "awaiting_payment" ? getPayLaterRequestState() : null,
  ]);
  const windowOpen =
    order.status === "delivered" &&
    order.review_ends_at !== null &&
    isFuture(order.review_ends_at);
  const openClaim = claims.find((claim) =>
    ["open", "seller_responded", "corrected", "escalated"].includes(claim.status),
  );
  const inProgress = ["assigned", "delivered"].includes(order.status);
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
      {inProgress ? <AutoRefresh seconds={30} /> : null}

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
      {order.status === "awaiting_payment" && !pending ? (
        <PayLaterCard orderId={order.id} standing={payLater} request={payLaterRequest} />
      ) : null}
      {charge?.payment_due_at && !charge.settled_at && !charge.voided_at && order.status !== "cancelled" ? (
        <Alert tone="warning" title={`Payment due by ${formatDateTime(charge.payment_due_at)} (EAT)`}>
          This order was sent on pay later. Paying late suspends pay later.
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

      {delivered ? (
        <Card>
          <CardHeader
            title="Your reports"
            description={
              order.delivered_at
                ? `Delivered ${formatDateTime(order.delivered_at)} (EAT). AI detection results are an indication, not proof of who wrote a text.`
                : undefined
            }
          />
          {reports.length === 0 ? (
            <CardBody>
              <p>The reports are not available. Contact the administrator.</p>
            </CardBody>
          ) : (
            <ul className="divide-y divide-line">
              {reports.map((report) => (
                <li
                  key={report.report_id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6"
                >
                  <p>
                    <span className="font-semibold">{REPORT_KIND_LABEL[report.kind]}</span>
                    <span className="block text-sm text-ink-muted">
                      {formatBytes(report.size_bytes)}
                      {report.version > 1 ? `, corrected version ${report.version}` : ""}
                    </span>
                  </p>
                  {/* A plain link: prefetching would create download links nobody asked for. */}
                  <a
                    href={`/buyer/orders/${order.id}/reports/${report.report_id}`}
                    className={buttonStyles({ variant: "secondary" })}
                  >
                    <Download aria-hidden className="size-4" />
                    Download
                  </a>
                </li>
              ))}
            </ul>
          )}
          {windowOpen ? (
            <CardBody className="border-t border-line">
              <p>
                Check your reports. Report a problem by{" "}
                <strong>{formatDateTime(order.review_ends_at!)} (EAT)</strong>:{" "}
                <Countdown until={order.review_ends_at!} refreshOnEnd />. After that the order
                completes.
              </p>
            </CardBody>
          ) : order.status === "completed" ? (
            <CardBody className="border-t border-line">
              <p>The time to report a problem has ended and the order is complete.</p>
            </CardBody>
          ) : null}
        </Card>
      ) : order.status === "assigned" ? (
        <Alert tone="info" title="A checker is working on your order">
          You can message them below. Your reports appear here as soon as they are ready, and you
          are told by email and on this site.
        </Alert>
      ) : null}

      {claims.length > 0 ? (
        <Card>
          <CardHeader title="Reported problems" />
          <ul className="divide-y divide-line">
            {claims.map((claim) => (
              <li key={claim.claim_id} className="space-y-3 px-4 py-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">{CLAIM_CATEGORY[claim.category]}</p>
                  <StatusBadge status={CLAIM_STATUS[claim.status]} />
                </div>
                <p className="break-words whitespace-pre-wrap text-ink-muted">{claim.description}</p>
                {claim.resolution_note ? <p>Decision: {claim.resolution_note}</p> : null}
                {claim.status === "open" && claim.seller_response_due_at ? (
                  <>
                    <p>
                      The checker must answer by {formatDateTime(claim.seller_response_due_at)} (EAT):{" "}
                      <Countdown until={claim.seller_response_due_at} refreshOnEnd />
                    </p>
                    <WithdrawReport orderId={order.id} claimId={claim.claim_id} />
                  </>
                ) : null}
                {claim.status === "corrected" ? (
                  <div className="space-y-4">
                    <p>The checker sent corrected reports. Download them above and check.</p>
                    <AcceptCorrection orderId={order.id} claimId={claim.claim_id} />
                    {order.review_ends_at && isFuture(order.review_ends_at) ? (
                      <RejectCorrection orderId={order.id} claimId={claim.claim_id} />
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      {order.status === "delivered" || order.status === "completed" ? (
        !openClaim ? (
          <Card>
            <CardHeader
              title="Report a problem"
              description={
                windowOpen
                  ? "Something missing or wrong with the reports?"
                  : "The time to report a problem with the reports has ended. You can still report a fake report within 30 days, or a leaked document at any time."
              }
            />
            <CardBody>
              <ReportProblemForm orderId={order.id} inWindow={windowOpen} />
            </CardBody>
          </Card>
        ) : null
      ) : null}

      <ChatView orderId={order.id} />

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
