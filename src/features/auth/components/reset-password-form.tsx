"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { updatePasswordAction } from "../actions";
import { PASSWORD_MIN_LENGTH } from "../schemas";

export function ResetPasswordForm({ oobCode }: { oobCode?: string }) {
  const [state, action] = useActionState(updatePasswordAction, idleState);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      {oobCode ? <input type="hidden" name="oobCode" value={oobCode} /> : null}
      <TextField
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint={`At least ${PASSWORD_MIN_LENGTH} characters, with a letter and a number.`}
        errors={state.fieldErrors?.password}
      />
      <TextField
        label="Repeat new password"
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        required
        errors={state.fieldErrors?.confirmPassword}
      />
      <SubmitButton className="w-full" pendingLabel="Saving password">
        Save new password
      </SubmitButton>
    </form>
  );
}
