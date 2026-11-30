import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DetailList } from "@/components/ui/detail-list";
import { DoneNotice } from "@/components/ui/done-notice";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { DataTable } from "@/components/ui/table";
import { requireRole } from "@/features/auth/session";
import { listCheckTypes } from "@/features/catalog/queries";
import {
  BuyerPriceForm,
  ExchangeRateForm,
  PaymentMethodForm,
  RemoveMethodButton,
  WithdrawPriceButton,
} from "@/features/pricing/components/pricing-forms";
import {
  getCurrentExchangeRate,
  listCurrentPrices,
  listPaymentMethods,
} from "@/features/pricing/queries";
import { formatRate, formatTurnaround, rateString } from "@/features/pricing/rules";
import { formatDateTime } from "@/lib/dates";
import { formatKes, formatUsdt, kesCentsToUsdt } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Pricing" };

export default async function AdminPricingPage({ searchParams }: PageProps<"/admin/pricing">) {
  await requireRole("admin");
  const [checkTypes, prices, rate, methods, { done }] = await Promise.all([
    listCheckTypes({ activeOnly: true }),
    listCurrentPrices(),
    getCurrentExchangeRate(),
    listPaymentMethods(),
    searchParams,
  ]);

  const activeIds = new Set(checkTypes.map((type) => type.id));
  const missing = [
    checkTypes.length === 0 ? "an available check type" : null,
    prices.some((price) => activeIds.has(price.service_type_id))
      ? null
      : "a price for an available check type",
    rate ? null : "an exchange rate",
    methods.length > 0 ? null : "a payment method",
  ].filter(Boolean);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Pricing and payments"
        description="What buyers pay and where they send it. Checkers never see these."
      />
      <DoneNotice done={done} />
      {missing.length > 0 ? (
        <Alert tone="warning" title="Buyers cannot order yet">
          Add {missing.join(", ")}.
        </Alert>
      ) : null}

      <Card className="overflow-hidden">
        <CardHeader title="Current prices" />
        <DataTable
          caption="Current buyer prices"
          rows={prices}
          rowKey={(price) => price.id}
          empty={<EmptyState title="No prices yet" description="Set the first one below." />}
          columns={[
            { header: "Check type", cell: (price) => price.service_types?.name },
            {
              header: "Delivery time",
              nowrap: true,
              cell: (price) => formatTurnaround(price.turnaround_minutes),
            },
            {
              header: "Price",
              nowrap: true,
              align: "right",
              cell: (price) => formatKes(price.price_kes_cents),
            },
            {
              header: "In USDT",
              nowrap: true,
              align: "right",
              cell: (price) =>
                rate
                  ? formatUsdt(
                      kesCentsToUsdt(price.price_kes_cents, rateString(rate.kes_per_usdt)),
                    )
                  : "No rate",
            },
            {
              header: "Change",
              cell: (price) =>
                activeIds.has(price.service_type_id) ? (
                  <WithdrawPriceButton
                    priceId={price.id}
                    label={`${price.service_types?.name}, ${formatTurnaround(price.turnaround_minutes)}`}
                  />
                ) : (
                  "Check type retired"
                ),
            },
          ]}
        />
      </Card>

      <Card>
        <CardHeader title="Set a price" />
        <CardBody>
          {checkTypes.length > 0 ? (
            <BuyerPriceForm checkTypes={checkTypes} />
          ) : (
            <p>Add a check type first.</p>
          )}
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="Exchange rate" />
        <CardBody className="space-y-5">
          {rate ? (
            <div>
              <p className="text-2xl font-semibold tabular-nums">
                1 USDT = KES {formatRate(rate.kes_per_usdt)}
              </p>
              <p className="mt-1 text-sm text-ink-muted">
                Set {formatDateTime(rate.created_at)} (EAT)
              </p>
            </div>
          ) : (
            <p>No rate has been set.</p>
          )}
          <ExchangeRateForm />
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Payment methods"
          description="One per currency. Saving a new one replaces the old."
        />
        <CardBody className="space-y-6">
          {methods.map((method) => (
            <section key={method.id} className="rounded-control border border-line p-4">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <h3 className="font-semibold">
                  {method.name} ({method.currency})
                </h3>
                <RemoveMethodButton methodId={method.id} name={method.name} />
              </div>
              <DetailList
                items={[
                  { label: "Send money to", value: method.receiver },
                  { label: "Instructions", value: method.instructions || "None" },
                  {
                    label: "Payments checked",
                    value:
                      method.provider === "binance_pay"
                        ? "Against Binance Pay records"
                        : "By you, from your own account",
                  },
                ]}
              />
            </section>
          ))}
          <PaymentMethodForm />
        </CardBody>
      </Card>
    </div>
  );
}
