"use client";

import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import {
  cancelSubscriptionAction,
  grantSubscriptionAction,
  saveAiServiceAction,
  saveServiceCostsAction,
  savePlanAction,
} from "../actions";

type Service = {
  code: string;
  name: string;
  description: string;
  provider: string;
  model: string;
  system_prompt: string;
  enabled: boolean;
};

export function ServiceForm({ service, keyReady }: { service: Service; keyReady: Record<string, boolean> }) {
  const [state, action] = useActionState(saveAiServiceAction, idleState);
  const [provider, setProvider] = useState(service.provider);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="code" value={service.code} />
      <TextField label="Name buyers see" name="name" defaultValue={service.name} maxLength={80} required errors={state.fieldErrors?.name} />
      <TextAreaField label="Description" name="description" rows={2} defaultValue={service.description} maxLength={400} required errors={state.fieldErrors?.description} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          label="Provider"
          name="provider"
          value={provider}
          onChange={(event) => setProvider(event.target.value)}
          errors={state.fieldErrors?.provider}
        >
          <option value="anthropic">Anthropic API</option>
          <option value="openai">OpenAI API</option>
        </SelectField>
        <TextField
          label="Model"
          name="model"
          defaultValue={service.model}
          maxLength={100}
          hint="Copy the exact model name from the provider's documentation."
          errors={state.fieldErrors?.model}
        />
      </div>
      {!keyReady[provider] ? (
        <p className="text-sm text-warning">
          The server has no key for this provider yet, so the service cannot be switched on.
        </p>
      ) : null}
      <TextAreaField
        label="Instructions to the AI"
        name="systemPrompt"
        rows={5}
        defaultValue={service.system_prompt}
        maxLength={4000}
        required
        hint="Buyers never see this. It is sent with every message."
        errors={state.fieldErrors?.systemPrompt}
      />
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" name="enabled" defaultChecked={service.enabled} className="size-5" />
        Offer this service to buyers
      </label>
      <SubmitButton pendingLabel="Saving">Save service</SubmitButton>
    </form>
  );
}

type PlanValues = {
  plan_id?: string;
  code?: string;
  name?: string;
  description?: string;
  price_kes_cents?: number;
  duration_days?: number;
  active?: boolean;
  services?: { code: string; quota: number }[];
};

export function PlanForm({
  plan,
  services,
}: {
  plan?: PlanValues;
  services: { code: string; name: string }[];
}) {
  const [state, action] = useActionState(savePlanAction, idleState);
  const included = new Map((plan?.services ?? []).map((s) => [s.code, s.quota]));
  const price = plan?.price_kes_cents ? (plan.price_kes_cents / 100).toFixed(2).replace(/\.00$/, "") : "";
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="planId" value={plan?.plan_id ?? ""} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Code"
          name="code"
          defaultValue={plan?.code}
          readOnly={Boolean(plan?.plan_id)}
          maxLength={41}
          required
          hint="Letters, numbers, - or _. Cannot be changed later."
          errors={state.fieldErrors?.code}
        />
        <TextField label="Name buyers see" name="name" defaultValue={plan?.name} maxLength={80} required errors={state.fieldErrors?.name} />
      </div>
      <TextField label="Short description" name="description" defaultValue={plan?.description} maxLength={400} errors={state.fieldErrors?.description} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="Price in KES"
          name="priceKes"
          inputMode="decimal"
          defaultValue={price}
          required
          hint="Paid from the buyer's website credit."
          errors={state.fieldErrors?.priceKes}
        />
        <TextField label="Days of access" name="durationDays" inputMode="numeric" defaultValue={plan?.duration_days ?? 30} required errors={state.fieldErrors?.durationDays} />
      </div>
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold">Services and messages included</legend>
        {services.map((service) => (
          <div key={service.code} className="flex flex-wrap items-center gap-3">
            <label className="flex min-w-48 items-center gap-2">
              <input type="checkbox" name={`include_${service.code}`} defaultChecked={included.has(service.code)} className="size-5" />
              {service.name}
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-muted">
              Messages
              <input
                type="number"
                name={`quota_${service.code}`}
                min={1}
                max={100000}
                defaultValue={included.get(service.code) ?? 100}
                className="min-h-11 w-28 rounded-control border border-line-strong bg-surface px-3 text-base text-ink"
              />
            </label>
          </div>
        ))}
      </fieldset>
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" name="active" defaultChecked={plan ? plan.active : true} className="size-5" />
        On sale
      </label>
      <SubmitButton pendingLabel="Saving">{plan?.plan_id ? "Save plan" : "Create plan"}</SubmitButton>
    </form>
  );
}

export function GrantForm({
  buyerId,
  buyerName,
  plans,
}: {
  buyerId: string;
  buyerName: string;
  plans: { plan_id: string; name: string }[];
}) {
  const [state, action] = useActionState(grantSubscriptionAction, idleState);
  return (
    <form action={action} className="space-y-3" noValidate>
      <p className="font-semibold">Grant a free subscription to {buyerName}</p>
      <FormMessage state={state} />
      <input type="hidden" name="buyerId" value={buyerId} />
      <SelectField label="Plan" name="planId" errors={state.fieldErrors?.planId}>
        {plans.map((plan) => (
          <option key={plan.plan_id} value={plan.plan_id}>
            {plan.name}
          </option>
        ))}
      </SelectField>
      <TextField label="Days (optional)" name="days" inputMode="numeric" hint="Leave empty to use the plan's length." errors={state.fieldErrors?.days} />
      <TextAreaField label="Reason" name="note" rows={2} maxLength={500} required hint="Kept in the audit log. No sale is recorded." errors={state.fieldErrors?.note} />
      <SubmitButton pendingLabel="Granting">Grant subscription</SubmitButton>
    </form>
  );
}

export function CancelSubscriptionButton({
  subscriptionId,
  label,
}: {
  subscriptionId: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(cancelSubscriptionAction, idleState);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Cancel
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Cancel ${label}?`}>
        <form action={action} className="space-y-4" noValidate>
          <p>
            Access stops now. No money is moved: if the buyer is owed a refund, record it as a
            credit adjustment under Finance.
          </p>
          <FormMessage state={state} />
          <input type="hidden" name="subscriptionId" value={subscriptionId} />
          <TextAreaField label="Reason" name="reason" rows={3} maxLength={500} required hint="Kept in the audit log and shown to the buyer." errors={state.fieldErrors?.reason} />
          <div className="flex flex-wrap gap-3">
            <SubmitButton variant="danger" pendingLabel="Cancelling">
              Cancel subscription
            </SubmitButton>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Keep it
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function ServiceCostsForm({
  code,
  input,
  output,
}: {
  code: string;
  input: number | null;
  output: number | null;
}) {
  const [state, action] = useActionState(saveServiceCostsAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="flex flex-wrap items-end gap-3" noValidate>
      <input type="hidden" name="code" value={code} />
      <TextField
        label="Input USD per 1M tokens"
        name="input"
        inputMode="decimal"
        defaultValue={values?.input ?? (input ?? "")}
        errors={state.fieldErrors?.input}
      />
      <TextField
        label="Output USD per 1M tokens"
        name="output"
        inputMode="decimal"
        defaultValue={values?.output ?? (output ?? "")}
        errors={state.fieldErrors?.output}
      />
      <SubmitButton variant="secondary" pendingLabel="Saving">
        Save prices
      </SubmitButton>
      <FormMessage state={state} />
    </form>
  );
}
