"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { useHydrated } from "@/components/forms/use-hydrated";
import { Button } from "@/components/ui/button";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import {
  confirmFromRecordAction,
  confirmPaymentAction,
  dismissMismatchAction,
  rejectPaymentAction,
} from "../actions";

/** Confirm from the administrator's own statement. Nothing is pre-filled. */
export function ManualConfirmForm({
  paymentId,
  expectedReceiver,
}: {
  paymentId: string;
  expectedReceiver: string;
}) {
  const [state, action, pending] = useActionState(confirmPaymentAction, idleState);
  const hydrated = useHydrated();
  const [choice, setChoice] = useState("");
  // Sent by hand so a refusal keeps everything the administrator typed.
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };
  return (
    <form onSubmit={submit} inert={!hydrated} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <input type="hidden" name="expectedReceiver" value={expectedReceiver} />
      <SelectField
        label="Currency received"
        name="currency"
        required
        defaultValue=""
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
        autoComplete="off"
        errors={state.fieldErrors?.amount}
      />
      <SelectField
        label="Account that received it"
        name="receiverChoice"
        required
        value={choice}
        onChange={(event) => setChoice(event.target.value)}
        errors={state.fieldErrors?.receiverChoice}
      >
        <option value="" disabled>
          Choose an account
        </option>
        <option value="expected">{expectedReceiver} (the one requested)</option>
        <option value="other">A different account</option>
      </SelectField>
      {choice === "other" ? (
        <TextField
          label="The account that received it"
          name="otherReceiver"
          maxLength={200}
          autoComplete="off"
          errors={state.fieldErrors?.otherReceiver}
        />
      ) : null}
      <TextField
        label="Time received (EAT)"
        name="paidAt"
        type="datetime-local"
        step={1}
        required
        errors={state.fieldErrors?.paidAt}
      />
      <label className="flex min-h-11 items-start gap-3 text-sm">
        <input type="checkbox" name="recordMismatch" className="mt-0.5 size-5 accent-brand" />
        <span>
          These details are exactly what my account shows. If they differ from what was
          requested, record a mismatch.
        </span>
      </label>
      <Button type="submit" disabled={pending} aria-live="polite">
        {pending ? "Checking" : "Check and confirm payment"}
      </Button>
      <p className="text-sm text-ink-muted">
        Confirming releases the order. It cannot be undone.
      </p>
    </form>
  );
}

export function ConfirmRecordForm({
  paymentId,
  matches,
}: {
  paymentId: string;
  matches: boolean;
}) {
  const [state, action] = useActionState(confirmFromRecordAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="paymentId" value={paymentId} />
      {matches ? null : <input type="hidden" name="recordMismatch" value="on" />}
      <SubmitButton variant={matches ? "primary" : "secondary"} pendingLabel="Saving">
        {matches ? "Confirm payment and release order" : "Record as a mismatch"}
      </SubmitButton>
    </form>
  );
}

export function RejectPaymentForm({ paymentId }: { paymentId: string }) {
  const [state, action] = useActionState(rejectPaymentAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <TextAreaField
        label="Reason"
        name="reason"
        rows={3}
        maxLength={500}
        required
        hint="The buyer sees this."
        defaultValue={state.values?.reason}
        errors={state.fieldErrors?.reason}
      />
      <SubmitButton variant="danger" pendingLabel="Rejecting">
        Reject payment
      </SubmitButton>
    </form>
  );
}

export function DismissMismatchForm({ paymentId }: { paymentId: string }) {
  const [state, action] = useActionState(dismissMismatchAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="paymentId" value={paymentId} />
      <TextAreaField
        label="Why no credit is due"
        name="note"
        rows={3}
        maxLength={500}
        required
        hint="Kept for your records."
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton variant="secondary" pendingLabel="Closing">
        Close without credit
      </SubmitButton>
    </form>
  );
}
