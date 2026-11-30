import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { getLedgerBalances, pageJournal, runLedgerCheck } from "@/features/finance/queries";
import {
  ACCOUNT_LABELS,
  EVENT_LABELS,
  LEDGER_CHECK_LABELS,
  summariseBooks,
} from "@/features/finance/rules";
import { toPageNumber } from "@/features/orders/rules";
import { orderReference } from "@/features/orders/status";
import { formatAmount } from "@/features/payments/format";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata, Route } from "next";

export const metadata: Metadata = { title: "Finance" };

export default async function AdminFinancePage({
  searchParams,
}: PageProps<"/admin/finance">) {
  await requireRole("admin");
  const page = toPageNumber((await searchParams).page);
  const [balances, checks, journal] = await Promise.all([
    getLedgerBalances(),
    runLedgerCheck(),
    pageJournal(page),
  ]);
  const books = summariseBooks(balances);
  const failed = checks.filter((check) => !check.passed);
  const pageLink = (next: number) => `/admin/finance?page=${next}#journal` as Route;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Finance"
        description="Totals from the ledger, in KES. USDT payments count at the rate quoted on their order."
        action={
          <Link href="/admin/finance/credit" className={buttonStyles({ variant: "secondary" })}>
            Buyer credit and refunds
          </Link>
        }
      />

      <section aria-labelledby="money-heading" className="space-y-3">
        <h2 id="money-heading" className="text-lg font-semibold">
          Money held and owed
        </h2>
        <SummaryStrip
          items={[
            {
              label: "Cash",
              value: formatKes(books.cash),
              hint: "Confirmed money in, less refunds and checker payouts.",
            },
            {
              label: ACCOUNT_LABELS.order_funds,
              value: formatKes(books.heldForOrders),
              hint: "Paid for orders not yet delivered.",
            },
            { label: ACCOUNT_LABELS.buyer_credit, value: formatKes(books.creditOwed) },
            { label: ACCOUNT_LABELS.seller_payable, value: formatKes(books.owedToSellers) },
            { label: ACCOUNT_LABELS.buyer_receivable, value: formatKes(books.owedByBuyers) },
          ]}
        />
      </section>

      <section aria-labelledby="margin-heading" className="space-y-3">
        <h2 id="margin-heading" className="text-lg font-semibold">
          Earned to date
        </h2>
        <SummaryStrip
          items={[
            { label: "Sales", value: formatKes(books.sales), hint: "Delivered orders." },
            { label: ACCOUNT_LABELS.seller_cost, value: formatKes(books.sellerCost) },
            {
              label: ACCOUNT_LABELS.credit_adjustments,
              value: formatKes(books.adjustments),
              hint: "Credit you added, less credit you removed.",
            },
            {
              label: "Platform margin",
              value: formatKes(books.margin),
              hint: "Sales less checker earnings and adjustments. Provider fees are not included.",
            },
          ]}
        />
      </section>

      {failed.length > 0 ? (
        <Alert tone="danger" title="The ledger does not agree with the records">
          Stop paying out until this is explained. Failed:{" "}
          {failed
            .map(
              (check) =>
                `${LEDGER_CHECK_LABELS[check.check_name] ?? check.check_name} (${check.difference_count})`,
            )
            .join("; ")}
          .
        </Alert>
      ) : (
        <Card>
          <CardHeader title="Ledger check" description="Run each time this page loads." />
          <CardBody>
            <ul className="space-y-1.5 text-sm">
              {checks.map((check) => (
                <li key={check.check_name}>
                  {LEDGER_CHECK_LABELS[check.check_name] ?? check.check_name}:{" "}
                  <span className="font-semibold text-success">passed</span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      )}

      <Card className="scroll-mt-20 overflow-hidden" id="journal">
        <CardHeader
          title="Journal"
          description="Newest first. Entries cannot be edited or deleted; corrections add new ones."
        />
        <DataTable
          caption="Ledger journal"
          rows={journal.entries}
          rowKey={(entry) => entry.id}
          empty={
            <EmptyState
              title="No money has moved yet"
              description="Confirmed payments, credit, refunds and payouts are written here."
            />
          }
          columns={[
            { header: "Date (EAT)", nowrap: true, cell: (e) => formatDateTime(e.created_at) },
            {
              header: "Event",
              cell: (e) => (
                <>
                  <span className="font-semibold">{EVENT_LABELS[e.event]}</span>
                  {e.currency && e.currency !== "KES" && e.currency_amount !== null ? (
                    <span className="block text-ink-muted">
                      {formatAmount(e.currency, e.currency_amount)}
                    </span>
                  ) : null}
                </>
              ),
            },
            {
              header: "Who",
              cell: (e) => (e.buyer ?? e.seller)?.full_name || "Not named",
            },
            {
              header: "Order",
              nowrap: true,
              cell: (e) => (e.orders ? orderReference(e.orders.order_number) : "None"),
            },
            {
              header: "Entry",
              cell: (e) => (
                <ul>
                  {[...e.ledger_lines]
                    .sort((a, b) => b.amount_kes_cents - a.amount_kes_cents)
                    .map((line) => (
                      <li key={line.account}>
                        {line.amount_kes_cents > 0 ? "Debit" : "Credit"}{" "}
                        {ACCOUNT_LABELS[line.account]}{" "}
                        <span className="whitespace-nowrap">
                          {formatKes(Math.abs(line.amount_kes_cents))}
                        </span>
                      </li>
                    ))}
                </ul>
              ),
            },
          ]}
        />
        {page > 1 || journal.hasOlder ? (
          <div className="flex justify-between gap-4 border-t border-line px-4 py-3 text-sm font-semibold sm:px-6">
            {page > 1 ? (
              <Link href={pageLink(page - 1)} className="py-2 underline">
                Newer
              </Link>
            ) : (
              <span />
            )}
            {journal.hasOlder ? (
              <Link href={pageLink(page + 1)} className="py-2 underline">
                Older
              </Link>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
