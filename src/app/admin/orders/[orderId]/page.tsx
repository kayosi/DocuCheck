import { Download } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Countdown } from "@/components/ui/countdown";
import { DetailList } from "@/components/ui/detail-list";
import { DoneNotice } from "@/components/ui/done-notice";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { requireRole } from "@/features/auth/session";
import { ReleaseChecker, ScanResultForm } from "@/features/booking/components/admin-forms";
import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { listOrderAssignments, listOrderDocuments } from "@/features/booking/queries";
import { RELEASE_REASON_LABELS } from "@/features/booking/rules";
import { formatBytes } from "@/features/documents/rules";
import { SCAN_STATUS } from "@/features/documents/status";
import { AdminCancelOrder } from "@/features/finance/components/admin-buttons";
import { getAdminOrder } from "@/features/finance/queries";
import { owedCents } from "@/features/orders/rules";
import { ORDER_STATUS, orderReference } from "@/features/orders/status";
import { formatAmount } from "@/features/payments/format";
import { PAYMENT_STATUS } from "@/features/payments/status";
import { formatRate } from "@/features/pricing/rules";
import { formatDateTime } from "@/lib/dates";
import { formatKes, formatUsdt } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Order" };

const ACCESS_BASIS = {
  verified_payment: "Confirmed payment",
  website_credit: "Website credit",
  pay_later: "Approved pay later",
} as const;

export default async function AdminOrderPage({
  params,
  searchParams,
}: PageProps<"/admin/orders/[orderId]">) {
  await requireRole("admin");
  const { orderId } = await params;
  if (!uuidSchema.safeParse(orderId).success) notFound();
  await runDeadlineSweep();
  const [order, assignments, documents, { done }] = await Promise.all([
    getAdminOrder(orderId),
    listOrderAssignments(orderId),
    listOrderDocuments(orderId),
    searchParams,
  ]);
  if (!order) notFound();

  const reference = orderReference(order.order_number);
  const charge = order.order_charges;
  const open = order.status !== "cancelled" && order.status !== "completed";
  const waiting = order.payments.some((payment) => payment.status === "pending");
  const payments = [...order.payments].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const history = [...order.order_status_history].sort((a, b) => b.id - a.id);

  return (
    <div className="space-y-6">
      <Link href="/admin/orders" className="inline-block py-1 text-sm font-semibold underline">
        All orders
      </Link>
      <PageHeader
        title={`Order ${reference}`}
        description={order.service_types?.name ?? "Check type unavailable"}
      />
      <DoneNotice done={done} />

      <Card>
        <CardHeader title="Order" />
        <CardBody>
          <DetailList
            items={[
              { label: "Status", value: <StatusBadge status={ORDER_STATUS[order.status]} /> },
              {
                label: "Buyer",
                value: (
                  <Link href={`/admin/finance/credit/${order.buyer_id}`} className="underline">
                    {order.buyer?.full_name || "Unnamed"}
                  </Link>
                ),
              },
              {
                label: "Checker",
                value: order.seller ? order.seller.full_name || "Unnamed" : "None",
              },
              { label: "Placed", value: formatDateTime(order.created_at) },
              { label: "Deadline (EAT)", value: formatDateTime(order.buyer_deadline_at) },
              {
                label: "Opened to checkers on",
                value: order.access_basis ? ACCESS_BASIS[order.access_basis] : "Not opened",
              },
              ...(order.cancellation_reason
                ? [{ label: "Cancellation reason", value: order.cancellation_reason }]
                : []),
            ]}
          />
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Document"
          description="Files come from buyers. Scan a file before opening it."
        />
        {documents.length === 0 ? (
          <CardBody>
            <p>No file is stored for this order.</p>
          </CardBody>
        ) : (
          <ul className="divide-y divide-line">
            {documents.map((document) => (
              <li key={document.id} className="space-y-4 px-4 py-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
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
                    <a
                      href={`/admin/orders/${order.id}/documents/${document.id}`}
                      className={buttonStyles({ variant: "secondary" })}
                    >
                      <Download aria-hidden className="size-4" />
                      Download
                    </a>
                  ) : null}
                </div>
                {open &&
                (document.scan_status === "pending" || document.scan_status === "failed") ? (
                  <>
                    <p className="max-w-2xl text-sm">
                      No malware scanner is connected, so no checker can receive this file yet.
                      Download it, scan it with your own up-to-date scanner and record what the
                      scanner reported.
                    </p>
                    <ScanResultForm orderId={order.id} documentId={document.id} />
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="Checkers" />
        {assignments.length === 0 ? (
          <CardBody>
            <p>Nobody has booked this order.</p>
          </CardBody>
        ) : (
          <ul className="divide-y divide-line">
            {assignments.map((assignment) => {
              const working = !assignment.released_at && order.status === "assigned";
              return (
                <li key={assignment.id} className="space-y-1 px-4 py-4 sm:px-6">
                  <p className="flex flex-wrap justify-between gap-x-4">
                    <Link
                      href={`/admin/sellers/${assignment.seller_id}`}
                      className="font-semibold underline"
                    >
                      {assignment.seller?.full_name || "Unnamed"}
                    </Link>
                    <span className="font-semibold">
                      {assignment.release_reason ? (
                        RELEASE_REASON_LABELS[assignment.release_reason]
                      ) : working ? (
                        <Countdown until={assignment.upload_due_at} refreshOnEnd />
                      ) : (
                        ORDER_STATUS[order.status].label
                      )}
                    </span>
                  </p>
                  <p className="text-sm text-ink-muted">
                    Booked {formatDateTime(assignment.assigned_at)}, upload due{" "}
                    {formatDateTime(assignment.upload_due_at)}
                    {assignment.released_at
                      ? `, taken back ${formatDateTime(assignment.released_at)}`
                      : ""}
                    . Agreed rate {formatKes(assignment.agreed_rate_kes_cents)}.
                  </p>
                </li>
              );
            })}
          </ul>
        )}
        {order.status === "assigned" ? (
          <CardBody className="border-t border-line">
            <ReleaseChecker orderId={order.id} reference={reference} />
          </CardBody>
        ) : null}
      </Card>

      <Card>
        <CardHeader title="Money" />
        <CardBody>
          {charge ? (
            <DetailList
              items={[
                { label: "Buyer price", value: formatKes(charge.price_kes_cents) },
                ...(charge.price_usdt === null || charge.kes_per_usdt === null
                  ? []
                  : [
                      {
                        label: "In USDT",
                        value: `${formatUsdt(charge.price_usdt)} at KES ${formatRate(charge.kes_per_usdt)} per USDT`,
                      },
                    ]),
                {
                  label: "Credit applied",
                  value: formatKes(charge.credit_applied_kes_cents),
                },
                {
                  label: "Still owed",
                  value: formatKes(
                    owedCents({
                      status: order.status,
                      order_charges: charge,
                    }),
                  ),
                },
                {
                  label: "Settled",
                  value: charge.settled_at
                    ? formatDateTime(charge.settled_at)
                    : charge.voided_at
                      ? "Cancelled unpaid"
                      : "Not yet",
                },
              ]}
            />
          ) : (
            <p>This order has no price.</p>
          )}
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Payments" />
        {payments.length === 0 ? (
          <CardBody>
            <p>No transaction ID has been sent for this order.</p>
          </CardBody>
        ) : (
          <ul className="divide-y divide-line">
            {payments.map((payment) => (
              <li
                key={payment.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6"
              >
                <div className="min-w-0">
                  <Link
                    href={`/admin/payments/${payment.id}`}
                    className="font-semibold break-all underline"
                  >
                    {payment.provider_transaction_id}
                  </Link>
                  <p className="text-sm text-ink-muted">
                    {formatAmount(payment.currency, payment.expected_amount)} asked, sent{" "}
                    {formatDateTime(payment.created_at)}
                  </p>
                </div>
                <StatusBadge status={PAYMENT_STATUS[payment.status]} />
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader title="History" />
        <ol className="divide-y divide-line">
          {history.map((entry) => (
            <li key={entry.id} className="px-4 py-3 sm:px-6">
              <p className="font-semibold">{ORDER_STATUS[entry.to_status].label}</p>
              <p className="text-sm text-ink-muted">
                {formatDateTime(entry.created_at)}
                {entry.reason ? `: ${entry.reason}` : ""}
              </p>
            </li>
          ))}
        </ol>
      </Card>

      {open ? (
        <Card>
          <CardHeader
            title="Cancel order"
            description="Anything paid, including credit used, returns to the buyer as website credit. An unpaid amount is no longer owed."
          />
          <CardBody>
            {waiting ? (
              <p>Decide the pending payment before cancelling.</p>
            ) : (
              <AdminCancelOrder
                orderId={order.id}
                reference={reference}
                refund="Anything paid returns to the buyer as website credit."
              />
            )}
          </CardBody>
        </Card>
      ) : null}
    </div>
  );
}
