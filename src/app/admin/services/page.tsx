import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { PlanForm, ServiceForm } from "@/features/ai/components/admin-forms";
import { listAdminPlans, listAdminServices } from "@/features/ai/queries";
import { requireRole } from "@/features/auth/session";
import { serverEnv } from "@/lib/env/server";
import { formatKes } from "@/lib/money";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "AI services" };

export default async function AdminServicesPage() {
  await requireRole("admin");
  const [services, plans] = await Promise.all([listAdminServices(), listAdminPlans()]);
  const env = serverEnv();
  // Only whether a key exists is passed on. The key itself never reaches a page.
  const keyReady = { anthropic: Boolean(env.ANTHROPIC_API_KEY), openai: Boolean(env.OPENAI_API_KEY) };
  const serviceChoices = services.map((s) => ({ code: s.code, name: s.name }));

  return (
    <div className="space-y-6">
      <PageHeader
        title="AI services and plans"
        description="Services Academic Tools Hub runs through a provider you pay for. Buyers subscribe with website credit. Chat text is deleted after 24 hours and is never shown to you."
      />
      {!keyReady.anthropic && !keyReady.openai ? (
        <Alert tone="warning" title="No provider key is set">
          Add ANTHROPIC_API_KEY or OPENAI_API_KEY to the server settings, redeploy, then switch a
          service on. Use a provider and plan whose terms allow reselling the service to your
          customers.
        </Alert>
      ) : null}

      <section className="space-y-4" aria-labelledby="services-heading">
        <h2 id="services-heading" className="text-xl font-semibold">
          Services
        </h2>
        {services.map((service) => (
          <Card key={service.code}>
            <CardHeader
              title={service.name}
              action={
                <Badge tone={service.enabled ? "success" : "neutral"}>
                  {service.enabled ? "On" : "Off"}
                </Badge>
              }
            />
            <CardBody>
              <ServiceForm service={service} keyReady={keyReady} />
            </CardBody>
          </Card>
        ))}
      </section>

      <section className="space-y-4" aria-labelledby="plans-heading">
        <h2 id="plans-heading" className="text-xl font-semibold">
          Plans
        </h2>
        {plans.length === 0 ? (
          <EmptyState
            title="No plans yet"
            description="Create a bundle with every service, or a single plan with one."
          />
        ) : (
          plans.map((plan) => (
            <Card key={plan.plan_id}>
              <CardHeader
                title={plan.name}
                description={`${formatKes(plan.price_kes_cents)} for ${plan.duration_days} days. ${plan.subscribers} current subscribers.`}
                action={
                  <Badge tone={plan.active ? "success" : "neutral"}>
                    {plan.active ? "On sale" : "Off sale"}
                  </Badge>
                }
              />
              <CardBody>
                <details>
                  <summary className="cursor-pointer py-1 font-semibold">Edit this plan</summary>
                  <div className="mt-4">
                    <Alert tone="info">
                      Changes apply to new purchases only. People who already subscribed keep what
                      they bought.
                    </Alert>
                    <div className="mt-4">
                      <PlanForm plan={plan} services={serviceChoices} />
                    </div>
                  </div>
                </details>
              </CardBody>
            </Card>
          ))
        )}
        <Card>
          <CardHeader title="New plan" />
          <CardBody>
            <PlanForm services={serviceChoices} />
          </CardBody>
        </Card>
      </section>
    </div>
  );
}
