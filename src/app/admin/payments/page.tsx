import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { CheckProviderButton } from "@/features/finance/components/admin-buttons";
import { PaymentQueue } from "@/features/finance/components/payment-queue";
import {
  getProviderSyncState,
  listDuplicateAttempts,
  listOpenMismatches,
  listPendingPayments,
  listUnclaimedRecords,
  pagePayments,
  QUEUE_LIMIT,
} from "@/features/finance/queries";
import { toPageNumber } from "@/features/orders/rules";
import { formatAmount } from "@/features/payments/format";
import { PAYMENT_STATUS, type PaymentStatus } from "@/features/payments/status";
import { paymentConfig } from "@/features/payments/verification.server";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/dates";

import type { Metadata, Route } from "next";

export const metadata: Metadata = { title: "Payments" };

const MODE_TEXT = {
  manual: "Manual. You confirm every payment from your own account.",
  assisted:
    "Assisted. Binance records are fetched and compared, and you confirm each match.",
  automatic: "Automatic. A Binance Pay payment is confirmed when every detail matches.",
} as const;

const toStatus = (value: unknown): PaymentStatus | null =>
  typeof value === "string" && Object.hasOwn(PAYMENT_STATUS, value)
    ? (value as PaymentStatus)
    : null;

export default async function AdminPaymentsPage({
  searchParams,
}: PageProps<"/admin/payments">) {
  await requireRole("admin");
  const query = await searchParams;
  const status = toStatus(query.status);
  const page = toPageNumber(query.page);
  const [pending, mismatches, unclaimed, duplicates, sync, history] = await Promise.all([
    listPendingPayments(),
    listOpenMismatches(),
    listUnclaimedRecords(),
    listDuplicateAttempts(),
    getProviderSyncState(),
    pagePayments(status, page),
  ]);
  const config = paymentConfig();
  const historyLink = (next: { status?: PaymentStatus | null; page?: number }) => {
    const params = new URLSearchParams();
    const chosen = next.status === undefined ? status : next.status;
    if (chosen) params.set("status", chosen);
    if (next.page && next.page > 1) params.set("page", String(next.page));
    const text = params.toString();
    return `/admin/payments${text ? `?${text}` : ""}#history` as Route;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        description="An order opens to checkers only when its payment matches a trusted record."
      />

      <Card>
        <CardHeader title="Binance checking" />
        <CardBody className="space-y-4">
          {config.problem ? (
            <Alert tone="danger" title="Binance checking is switched off">
              {config.problem}
            </Alert>
          ) : null}
          <DetailList
            items={[
              { label: "Mode", value: MODE_TEXT[config.mode] },
              ...(config.mode === "manual"
                ? []
                : [
                    {
                      label: "Last successful check",
                      value: sync?.last_success_at
                        ? `${formatDateTime(sync.last_success_at)} (EAT)`
                        : "None yet",
                    },
                    ...(sync?.last_error
                      ? [{ label: "Latest problem", value: sync.last_error }]
                      : []),
                  ]),
            ]}
          />
          {config.mode === "manual" ? (
            <p className="text-sm text-ink-muted">
              To use Binance records, follow docs/PAYMENTS.md.
            </p>
          ) : (
            <CheckProviderButton />
          )}
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Waiting to be confirmed"
          description={`Oldest first, up to ${QUEUE_LIMIT}.`}
        />
        <PaymentQueue
          caption="Payments waiting to be confirmed"
          payments={pending}
          empty={{
            title: "Nothing is waiting",
            description: "Transaction IDs sent by buyers appear here until confirmed.",
          }}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Mismatches to resolve"
          description="Money that differs from what was asked. Turn it into credit, or close it."
        />
        <PaymentQueue
          caption="Mismatches to resolve"
          payments={mismatches}
          empty={{
            title: "No open mismatches",
            description: "Payments with a wrong amount, account or time appear here.",
          }}
        />
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Received but unclaimed"
          description="To credit one, open the buyer under Finance and enter its transaction ID."
          action={
            <Link href="/admin/finance/credit" className="text-sm font-semibold underline">
              Find a buyer
            </Link>
          }
        />
        <DataTable
          caption="Money received that no payment has claimed"
          rows={unclaimed}
          rowKey={(record) => record.id!}
          empty={
            <EmptyState
              title="Nothing unclaimed"
              description="Money on record that no order is using appears here."
            />
          }
          columns={[
            {
              header: "Received (EAT)",
              nowrap: true,
              cell: (r) => formatDateTime(r.paid_at!),
            },
            {
              header: "Transaction ID",
              cell: (r) => <span className="break-all">{r.transaction_id}</span>,
            },
            { header: "From", cell: (r) => r.payer_name ?? "Not given" },
            {
              header: "Amount",
              align: "right",
              nowrap: true,
              cell: (r) => formatAmount(r.currency!, r.amount!),
            },
          ]}
        />
      </Card>

      {duplicates.length > 0 ? (
        <Card>
          <CardHeader
            title="Reused transaction IDs"
            description="Refused automatically. A repeat from one account deserves a look."
          />
          <ul className="divide-y divide-line">
            {duplicates.map((attempt) => (
              <li key={attempt.id} className="px-4 py-3 text-sm sm:px-6">
                <span className="font-semibold">
                  {attempt.actor?.full_name || "Unnamed buyer"}
                </span>{" "}
                sent{" "}
                <span className="break-all">
                  {String(
                    (attempt.metadata as { transaction_id?: string }).transaction_id ?? "an ID",
                  )}
                </span>{" "}
                on {formatDateTime(attempt.created_at)}.{" "}
                <Link href={`/admin/orders/${attempt.entity_id}`} className="underline">
                  View order
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="scroll-mt-20 overflow-hidden" id="history">
        <CardHeader title="All payments" />
        <nav aria-label="Filter payments" className="flex flex-wrap gap-2 px-4 py-3 sm:px-6">
          {[null, ...(Object.keys(PAYMENT_STATUS) as PaymentStatus[])].map((option) => (
            <Link
              key={option ?? "all"}
              href={historyLink({ status: option })}
              aria-current={status === option ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-control border px-3 text-sm font-semibold",
                status === option
                  ? "border-brand bg-brand-soft"
                  : "border-line-strong hover:bg-subtle",
              )}
            >
              {option ? PAYMENT_STATUS[option].label : "All"}
            </Link>
          ))}
        </nav>
        <PaymentQueue
          caption="All payments"
          payments={history.payments}
          empty={{ title: "No payments here", description: "Nothing matches this filter." }}
        />
        {page > 1 || history.hasOlder ? (
          <div className="flex justify-between gap-4 border-t border-line px-4 py-3 text-sm font-semibold sm:px-6">
            {page > 1 ? (
              <Link href={historyLink({ page: page - 1 })} className="py-2 underline">
                Newer
              </Link>
            ) : (
              <span />
            )}
            {history.hasOlder ? (
              <Link href={historyLink({ page: page + 1 })} className="py-2 underline">
                Older
              </Link>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
