"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { requestPasswordResetAction } from "../actions";
import { IdentifierField } from "./identifier-field";
import { PhoneCodeForm } from "./phone-code-form";

export function ForgotPasswordForm({ allowPhone }: { allowPhone: boolean }) {
  const [state, action] = useActionState(requestPasswordResetAction, idleState);

  if (state.awaitingCode) {
    return <PhoneCodeForm phone={state.awaitingCode} purpose="recovery" message={state.message} />;
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <IdentifierField allowPhone={allowPhone} state={state} />
      <SubmitButton className="w-full" pendingLabel="Sending">
        {allowPhone ? "Send reset link or code" : "Send reset link"}
      </SubmitButton>
    </form>
  );
}
