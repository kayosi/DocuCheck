import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { TextField } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/page-header";
import { StatusBadge } from "@/components/ui/status-badge";
import { SummaryStrip } from "@/components/ui/summary-strip";
import { DataTable } from "@/components/ui/table";
import {
  CancelSubscriptionButton,
  GrantForm,
  ServiceCostsForm,
} from "@/features/ai/components/admin-forms";
import {
  getAiCostReport,
  getSubscriptionSummary,
  listAdminPlans,
  listAdminSubscriptions,
} from "@/features/ai/queries";
import { SUBSCRIPTION_STATUS, type SubscriptionStatus } from "@/features/ai/rules";
import { requireRole } from "@/features/auth/session";
import { findBuyers } from "@/features/finance/queries";
import { formatDateTime } from "@/lib/dates";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Subscriptions" };

export default async function AdminSubscriptionsPage({
  searchParams,
}: PageProps<"/admin/subscriptions">) {
  await requireRole("admin");
  const { q } = await searchParams;
  const search = typeof q === "string" ? q.trim() : "";
  const [summary, subscriptions, plans, buyers, costs] = await Promise.all([
    getSubscriptionSummary(),
    listAdminSubscriptions(),
    listAdminPlans(),
    search ? findBuyers(search) : Promise.resolve([]),
    getAiCostReport(30),
  ]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscriptions"
        description="Who has bought or been given an AI plan, and how much of it they have used. Chat content is never shown here."
      />
      <SummaryStrip
        items={[
          { label: "Active subscriptions", value: Number(summary?.active_subscriptions ?? 0) },
          { label: "Sold in 30 days", value: Number(summary?.sold_30d ?? 0) },
          {
            label: "Sales in 30 days",
            value: formatKes(Number(summary?.revenue_30d_kes_cents ?? 0)),
            hint: "Paid from website credit. Provider costs are not included.",
          },
          { label: "Messages in 30 days", value: Number(summary?.messages_30d ?? 0) },
          { label: "Provider errors in 30 days", value: Number(summary?.failed_30d ?? 0) },
        ]}
      />

      <Card className="overflow-hidden">
        <CardHeader
          title="Provider cost estimate, last 30 days"
          description="Token counts come from the provider's replies. Enter the provider's current price per million tokens to see an estimate. It is not an invoice: check it against the provider's bill."
        />
        <DataTable
          caption="Estimated provider cost by service"
          rows={costs}
          rowKey={(c) => c.service_code}
          empty={<EmptyState title="No services" description="Services appear here once created." />}
          columns={[
            { header: "Service", cell: (c) => c.service_name },
            { header: "Messages", cell: (c) => Number(c.messages) },
            {
              header: "Tokens in / out",
              cell: (c) =>
                `${Number(c.input_tokens).toLocaleString("en-KE")} / ${Number(c.output_tokens).toLocaleString("en-KE")}`,
            },
            {
              header: "Estimated cost",
              cell: (c) => {
                if (c.estimated_cost_usd === null) return "Enter prices";
                const missing = Number(c.messages) - Number(c.messages_with_tokens);
                return (
                  <span>
                    USD {Number(c.estimated_cost_usd).toFixed(2)}
                    {missing > 0 ? (
                      <span className="block text-sm text-ink-muted">
                        {missing} messages had no token count, so the cost is understated.
                      </span>
                    ) : null}
                  </span>
                );
              },
            },
            {
              header: "Provider prices",
              cell: (c) => (
                <ServiceCostsForm
                  code={c.service_code}
                  input={c.input_cost_usd_per_mtok}
                  output={c.output_cost_usd_per_mtok}
                />
              ),
            },
          ]}
        />
        <CardBody>
          <p className="text-sm text-ink-muted">
            Compare this with sales above. Sales are in KES and cost is in USD, so convert with your
            own exchange rate. A bundle shares its cost across services, so judge profit per plan, not
            per service.
          </p>
        </CardBody>
      </Card>

      <Card>
        <CardHeader
          title="Grant a free subscription"
          description="For trials and make-goods. It records no sale and needs a reason."
        />
        <CardBody className="space-y-4">
          <form method="get" role="search" className="flex max-w-lg flex-col gap-3 sm:flex-row sm:items-end">
            <div className="grow">
              <TextField
                key={search}
                label="Find a buyer"
                name="q"
                type="search"
                maxLength={100}
                hint="Name, email address or phone number"
                defaultValue={search}
              />
            </div>
            <Button type="submit" variant="secondary">
              Search
            </Button>
          </form>
          {search && buyers.length === 0 ? (
            <p className="text-sm text-ink-muted">No buyer matches. Check the spelling.</p>
          ) : null}
          {plans.length === 0 && search ? (
            <p className="text-sm text-ink-muted">Create a plan first.</p>
          ) : null}
          {plans.length > 0 &&
            buyers.slice(0, 5).map((buyer) => (
              <div key={buyer.buyer_id} className="rounded-control border border-line p-4">
                <GrantForm
                  buyerId={buyer.buyer_id}
                  buyerName={buyer.full_name || buyer.email}
                  plans={plans}
                />
              </div>
            ))}
        </CardBody>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="All subscriptions" description="The 200 most recent." />
        <DataTable
          caption="Subscriptions"
          rows={subscriptions}
          rowKey={(s) => s.id}
          empty={
            <EmptyState
              title="No subscriptions yet"
              description="They appear here when a buyer subscribes or you grant one."
            />
          }
          columns={[
            { header: "Buyer", cell: (s) => s.buyer_name || "Unnamed buyer" },
            { header: "Plan", cell: (s) => <span className="font-semibold">{s.plan_name}</span> },
            {
              header: "How",
              cell: (s) =>
                s.source === "credit" ? `Paid ${formatKes(s.price_kes_cents)}` : `Granted: ${s.note}`,
            },
            { header: "Ends", nowrap: true, cell: (s) => formatDateTime(s.ends_at) },
            { header: "Messages", align: "right", nowrap: true, cell: (s) => Number(s.messages_used) },
            {
              header: "Status",
              cell: (s) => (
                <div className="space-y-1">
                  <StatusBadge status={SUBSCRIPTION_STATUS[s.status as SubscriptionStatus]} />
                  {s.cancelled_reason ? (
                    <p className="text-sm text-ink-muted">{s.cancelled_reason}</p>
                  ) : null}
                </div>
              ),
            },
            {
              header: "Action",
              cell: (s) =>
                s.status === "active" ? (
                  <CancelSubscriptionButton subscriptionId={s.id} label={s.plan_name} />
                ) : null,
            },
          ]}
        />
      </Card>
    </div>
  );
}
