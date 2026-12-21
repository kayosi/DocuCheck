import Link from "next/link";
import { randomUUID } from "node:crypto";

import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import { BuyPlanForm } from "@/features/ai/components/buyer-forms";
import { listMySubscriptions, listPlans, listServices } from "@/features/ai/queries";
import {
  ACCURACY_NOTICE,
  CHAT_RETENTION_NOTICE,
  describePlanServices,
  PRIVACY_NOTICE,
  SUBSCRIPTION_STATUS,
  type SubscriptionStatus,
} from "@/features/ai/rules";
import { requireRole } from "@/features/auth/session";
import { getBuyerCreditBalance } from "@/features/payments/queries";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "AI services" };

export default async function BuyerServicesPage() {
  const viewer = await requireRole("buyer");
  const [services, plans, subscriptions, credit] = await Promise.all([
    listServices(),
    listPlans(),
    listMySubscriptions(),
    getBuyerCreditBalance(viewer.id),
  ]);
  const active = subscriptions.filter((s) => s.status === "active");

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI services"
        description="Subscribe to an AI assistant, a grammar editor and a design helper that Academic Tools Hub runs for you. Each plan has a set number of messages."
      />
      <Alert tone="info" title="Short-lived, private chats">
        <p>{CHAT_RETENTION_NOTICE}</p>
        <p className="mt-1">{PRIVACY_NOTICE}</p>
        <p className="mt-1">{ACCURACY_NOTICE}</p>
      </Alert>
      <SummaryStrip
        items={[
          {
            label: "Website credit",
            value: formatKes(credit),
            hint: "Plans are paid from your credit.",
          },
          { label: "Active subscriptions", value: active.length },
        ]}
      />

      <Card className="overflow-hidden">
        <CardHeader title="Your services" description="What you can use right now." />
        {services.length === 0 ? (
          <EmptyState
            title="No AI services are available yet"
            description="They will appear here as soon as they are switched on."
          />
        ) : (
          <ul className="divide-y divide-line">
            {services.map((service) => {
              const included = service.ends_at !== null;
              return (
                <li
                  key={service.code}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6"
                >
                  <div className="min-w-0">
                    <p className="font-semibold">{service.name}</p>
                    <p className="text-sm text-ink-muted">{service.description}</p>
                    <p className="mt-1 text-sm">
                      {included
                        ? `${service.remaining} messages left. Access ends ${formatDateTime(service.ends_at!)}.`
                        : "Not in any of your plans."}
                    </p>
                  </div>
                  {included ? (
                    <Link href={`/buyer/services/${service.code}`} className={buttonStyles()}>
                      Open
                    </Link>
                  ) : (
                    <Badge>Locked</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Plans"
          description="A bundle unlocks every service in it. A single plan unlocks one."
        />
        {plans.length === 0 ? (
          <EmptyState
            title="No plans on sale"
            description="Plans will appear here once they are available."
          />
        ) : (
          <div className="grid gap-px bg-line sm:grid-cols-2">
            {plans.map((plan) => {
              const short = credit < plan.price_kes_cents;
              return (
                <CardBody key={plan.plan_id} className="space-y-3 bg-surface">
                  <div>
                    <h3 className="text-lg font-semibold">{plan.name}</h3>
                    {plan.description ? (
                      <p className="text-sm text-ink-muted">{plan.description}</p>
                    ) : null}
                  </div>
                  <p className="text-2xl font-semibold tabular-nums">
                    {formatKes(plan.price_kes_cents)}
                    <span className="text-base font-normal text-ink-muted">
                      {" "}
                      for {plan.duration_days} days
                    </span>
                  </p>
                  <p className="text-sm">{describePlanServices(plan.services)}</p>
                  {short ? (
                    <Alert tone="warning">
                      You need {formatKes(plan.price_kes_cents - credit)} more website credit.{" "}
                      <Link href="/buyer/credit" className="font-medium underline">
                        Add credit
                      </Link>{" "}
                      by sending a payment and giving us the transaction ID.
                    </Alert>
                  ) : null}
                  <BuyPlanForm
                    planId={plan.plan_id}
                    priceCents={plan.price_kes_cents}
                    requestId={randomUUID()}
                    label={`Subscribe for ${formatKes(plan.price_kes_cents)}`}
                  />
                </CardBody>
              );
            })}
          </div>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="Your subscriptions" />
        <DataTable
          caption="Your subscriptions"
          rows={subscriptions}
          rowKey={(s) => s.id}
          empty={
            <EmptyState
              title="No subscriptions yet"
              description="Pick a plan above to get started."
            />
          }
          columns={[
            { header: "Plan", cell: (s) => <span className="font-semibold">{s.plan_name}</span> },
            {
              header: "Status",
              cell: (s) => <StatusBadge status={SUBSCRIPTION_STATUS[s.status as SubscriptionStatus]} />,
            },
            { header: "Ends", nowrap: true, cell: (s) => formatDateTime(s.ends_at) },
            {
              header: "Messages used",
              cell: (s) => (
                <ul className="space-y-0.5">
                  {s.services.map((service) => (
                    <li key={service.code}>
                      {service.name}: {service.used} of {service.quota}
                    </li>
                  ))}
                </ul>
              ),
            },
          ]}
        />
      </Card>
    </div>
  );
}
