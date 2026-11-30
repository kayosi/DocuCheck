"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { REFUND_METHODS } from "@/features/payments/rules";
import { idleState } from "@/lib/action-state";

import {
  adjustCreditAction,
  creditRecordAction,
  recordCashRefundAction,
  recordReceiptAction,
} from "../actions";

export function CreditRecordForm({
  recordId,
  buyerId,
  label,
}: {
  recordId: string;
  buyerId: string;
  /** For example "Add KES 259.00 credit". */
  label: string;
}) {
  const [state, action] = useActionState(creditRecordAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="recordId" value={recordId} />
      <input type="hidden" name="buyerId" value={buyerId} />
      <TextAreaField
        label="Reason"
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

export function AdjustCreditForm({
  buyerId,
  requestId,
}: {
  buyerId: string;
  /** New for each page load, so a double submission is recorded once. */
  requestId: string;
}) {
  const [state, action] = useActionState(adjustCreditAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="buyerId" value={buyerId} />
      <input type="hidden" name="requestId" value={requestId} />
      <SelectField
        key={values?.direction ?? ""}
        label="Change"
        name="direction"
        required
        defaultValue={values?.direction ?? ""}
        errors={state.fieldErrors?.direction}
      >
        <option value="" disabled>
          Add or remove
        </option>
        <option value="add">Add credit</option>
        <option value="remove">Remove credit</option>
      </SelectField>
      <TextField
        label="Amount (KES)"
        name="amount"
        inputMode="decimal"
        required
        defaultValue={values?.amount}
        errors={state.fieldErrors?.amount}
      />
      <TextAreaField
        label="Reason"
        name="note"
        rows={2}
        maxLength={500}
        required
        defaultValue={values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Saving">Save adjustment</SubmitButton>
    </form>
  );
}

export function CashRefundForm({ buyerId, requestId }: { buyerId: string; requestId: string }) {
  const [state, action] = useActionState(recordCashRefundAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="buyerId" value={buyerId} />
      <input type="hidden" name="requestId" value={requestId} />
      <TextField
        label="Amount refunded (KES)"
        name="amount"
        inputMode="decimal"
        required
        defaultValue={values?.amount}
        errors={state.fieldErrors?.amount}
      />
      <SelectField
        key={values?.method ?? ""}
        label="Sent by"
        name="method"
        required
        defaultValue={values?.method ?? ""}
        errors={state.fieldErrors?.method}
      >
        <option value="" disabled>
          Choose how you sent it
        </option>
        {Object.entries(REFUND_METHODS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Transaction reference"
        name="reference"
        required
        maxLength={200}
        autoComplete="off"
        hint="The reference of the money you sent. The buyer sees it."
        defaultValue={values?.reference}
        errors={state.fieldErrors?.reference}
      />
      <TextAreaField
        label="Note"
        name="note"
        rows={2}
        maxLength={500}
        required
        hint="Kept for your records."
        defaultValue={values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Recording">Record cash refund</SubmitButton>
    </form>
  );
}

export function ReceiptForm({ buyerId }: { buyerId: string }) {
  const [state, action] = useActionState(recordReceiptAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="buyerId" value={buyerId} />
      <TextField
        label="Transaction ID"
        name="transactionId"
        required
        maxLength={128}
        autoComplete="off"
        defaultValue={values?.transactionId}
        errors={state.fieldErrors?.transactionId}
      />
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
        maxLength={200}
        autoComplete="off"
        defaultValue={values?.receiver}
        errors={state.fieldErrors?.receiver}
      />
      <TextField
        label="Time received (EAT)"
        name="paidAt"
        type="datetime-local"
        step={1}
        required
        defaultValue={values?.paidAt}
        errors={state.fieldErrors?.paidAt}
      />
      <TextAreaField
        label="Reason"
        name="note"
        rows={2}
        maxLength={500}
        required
        defaultValue={values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Recording">Record money and add credit</SubmitButton>
    </form>
  );
}
