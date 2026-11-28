"use client";

import Link from "next/link";
import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { signInAction } from "../actions";
import { textLinkStyles } from "./auth-card";
import { IdentifierField } from "./identifier-field";
import { PhoneCodeForm } from "./phone-code-form";

export function SignInForm({ next, allowPhone }: { next: string | null; allowPhone: boolean }) {
  const [state, action] = useActionState(signInAction, idleState);

  if (state.awaitingCode) {
    return <PhoneCodeForm phone={state.awaitingCode} purpose="signup" message={state.message} />;
  }

  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <IdentifierField allowPhone={allowPhone} state={state} />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        errors={state.fieldErrors?.password}
      />
      <p className="text-sm">
        <Link href="/forgot-password" className={textLinkStyles}>
          Forgot your password?
        </Link>
      </p>
      <SubmitButton className="w-full" pendingLabel="Signing in">
        Sign in
      </SubmitButton>
    </form>
  );
}
