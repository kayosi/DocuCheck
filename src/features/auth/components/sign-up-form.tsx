"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { signUpAction } from "../actions";
import { PASSWORD_MIN_LENGTH } from "../schemas";
import { IdentifierField } from "./identifier-field";
import { PhoneCodeForm } from "./phone-code-form";

export function SignUpForm({ allowPhone }: { allowPhone: boolean }) {
  const [state, action] = useActionState(signUpAction, idleState);

  if (state.awaitingCode) {
    return <PhoneCodeForm phone={state.awaitingCode} purpose="signup" message={state.message} />;
  }
  if (state.status === "success") return <FormMessage state={state} />;

  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <TextField
        label="Full name"
        name="fullName"
        autoComplete="name"
        required
        defaultValue={state.values?.fullName}
        errors={state.fieldErrors?.fullName}
      />
      <IdentifierField allowPhone={allowPhone} state={state} />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        hint={`At least ${PASSWORD_MIN_LENGTH} characters, with a letter and a number.`}
        errors={state.fieldErrors?.password}
      />
      <SubmitButton className="w-full" pendingLabel="Creating account">
        Create account
      </SubmitButton>
    </form>
  );
}
