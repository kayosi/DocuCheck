"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { proposeRateAction, setDeliveryTimeAction } from "../actions";
import { DeliverySelect } from "./delivery-select";

export function CheckTypeSelect({
  checkTypes,
  value,
  errors,
}: {
  checkTypes: { id: string; name: string }[];
  value?: string;
  errors?: string[];
}) {
  return (
    <SelectField
      key={value ?? ""}
      label="Check type"
      name="serviceTypeId"
      required
      defaultValue={value ?? ""}
      errors={errors}
    >
      <option value="" disabled>
        Choose a check type
      </option>
      {checkTypes.map((type) => (
        <option key={type.id} value={type.id}>
          {type.name}
        </option>
      ))}
    </SelectField>
  );
}

export function ProposeRateForm({ checkTypes }: { checkTypes: { id: string; name: string }[] }) {
  const [state, action] = useActionState(proposeRateAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <CheckTypeSelect
        checkTypes={checkTypes}
        value={state.values?.serviceTypeId}
        errors={state.fieldErrors?.serviceTypeId}
      />
      <TextField
        label="Your rate (KES)"
        name="rate"
        inputMode="decimal"
        required
        hint="Your current approved rate stays in place until the new one is approved."
        defaultValue={state.values?.rate}
        errors={state.fieldErrors?.rate}
      />
      <SubmitButton pendingLabel="Sending">Send for approval</SubmitButton>
    </form>
  );
}

export function DeliveryTimeForm({ minutes }: { minutes: number | null }) {
  const [state, action] = useActionState(setDeliveryTimeAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <DeliverySelect
        value={state.values?.deliveryMinutes ?? (minutes ? String(minutes) : undefined)}
        errors={state.fieldErrors?.deliveryMinutes}
      />
      <SubmitButton pendingLabel="Saving">Save delivery time</SubmitButton>
    </form>
  );
}
