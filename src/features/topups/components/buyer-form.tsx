"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { requestTopupAction } from "../actions";

export function TopupRequestForm({ requestId }: { requestId: string }) {
  const [state, action] = useActionState(requestTopupAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="requestId" value={requestId} />
      <SelectField
        key={values?.currency ?? ""}
        label="Currency you sent"
        name="currency"
        required
        defaultValue={values?.currency ?? ""}
        errors={state.fieldErrors?.currency}
      >
        <option value="" disabled>
          Choose a currency
        </option>
        <option value="KES">KES</option>
        <option value="USDT">USDT</option>
      </SelectField>
      <TextField
        label="Amount you sent"
        name="amount"
        inputMode="decimal"
        required
        defaultValue={values?.amount}
        errors={state.fieldErrors?.amount}
      />
      <TextField
        label="Transaction ID"
        name="transactionId"
        autoComplete="off"
        required
        defaultValue={values?.transactionId}
        errors={state.fieldErrors?.transactionId}
      />
      <TextField
        label="Name or account you paid from (optional)"
        name="payerNote"
        maxLength={300}
        defaultValue={values?.payerNote}
        errors={state.fieldErrors?.payerNote}
      />
      <SubmitButton pendingLabel="Sending">Request credit</SubmitButton>
    </form>
  );
}
