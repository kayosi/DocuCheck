"use client";

import { useActionState } from "react";

import { Alert } from "@/components/ui/alert";
import { FormMessage } from "@/components/forms/form-message";
import { TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { verifyPhoneCodeAction } from "../actions";

export function PhoneCodeForm({
  phone,
  purpose,
  message,
}: {
  phone: string;
  purpose: "signup" | "recovery";
  message?: string;
}) {
  const [state, action] = useActionState(verifyPhoneCodeAction, idleState);
  return (
    <form action={action} className="space-y-4" noValidate>
      {state.status === "idle" && message ? <Alert tone="info">{message}</Alert> : null}
      <FormMessage state={state} />
      <input type="hidden" name="phone" value={phone} />
      <input type="hidden" name="purpose" value={purpose} />
      <TextField
        label={`Code sent to ${phone}`}
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        errors={state.fieldErrors?.code}
      />
      <SubmitButton className="w-full" pendingLabel="Checking code">
        Confirm code
      </SubmitButton>
    </form>
  );
}
