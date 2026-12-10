"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { fulfilTopupAction, receiptTopupAction, rejectTopupAction } from "../actions";

export function FulfilTopupForm({ topupId, label }: { topupId: string; label: string }) {
  const [state, action] = useActionState(fulfilTopupAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="topupId" value={topupId} />
      <TextAreaField
        label="What you checked"
        name="note"
        rows={2}
        maxLength={500}
        required
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Adding">{label}</SubmitButton>
    </form>
  );
}

export function ReceiptTopupForm({ topupId }: { topupId: string }) {
  const [state, action] = useActionState(receiptTopupAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-md space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="topupId" value={topupId} />
      <SelectField
        key={values?.currency ?? ""}
        label="Currency received"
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
        label="Amount received"
        name="amount"
        inputMode="decimal"
        required
        defaultValue={values?.amount}
        errors={state.fieldErrors?.amount}
      />
      <TextField
        label="Account that received it"
        name="receiver"
        required
        defaultValue={values?.receiver}
        errors={state.fieldErrors?.receiver}
      />
      <TextField
        label="Date and time shown in the account (Nairobi time)"
        name="paidAt"
        type="datetime-local"
        required
        defaultValue={values?.paidAt}
        errors={state.fieldErrors?.paidAt}
      />
      <TextAreaField
        label="What you saw"
        name="note"
        rows={2}
        maxLength={500}
        required
        defaultValue={values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Recording">Record receipt and add credit</SubmitButton>
    </form>
  );
}

export function RejectTopupForm({ topupId }: { topupId: string }) {
  const [state, action] = useActionState(rejectTopupAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="topupId" value={topupId} />
      <TextAreaField
        label="Reason the buyer will see"
        name="reason"
        rows={2}
        maxLength={500}
        required
        defaultValue={state.values?.reason}
        errors={state.fieldErrors?.reason}
      />
      <SubmitButton variant="secondary" pendingLabel="Rejecting">
        Reject request
      </SubmitButton>
    </form>
  );
}
