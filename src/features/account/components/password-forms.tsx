"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { changePasswordAction, signOutOtherDevicesAction } from "@/features/auth/actions";
import { PASSWORD_MIN_LENGTH } from "@/features/auth/schemas";
import { idleState } from "@/lib/action-state";

export function ChangePasswordForm() {
  const [state, action] = useActionState(changePasswordAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <TextField
        label="Current password"
        name="currentPassword"
        type="password"
        autoComplete="current-password"
        required
        errors={state.fieldErrors?.currentPassword}
      />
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
      <SubmitButton pendingLabel="Changing password">Change password</SubmitButton>
    </form>
  );
}

export function SignOutOtherDevicesForm() {
  const [state, action] = useActionState(signOutOtherDevicesAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4">
      <FormMessage state={state} />
      <p className="text-sm text-ink-muted">
        Use this if you signed in on a shared or lost phone or computer. You stay signed in here.
      </p>
      <SubmitButton variant="secondary" pendingLabel="Signing out">
        Sign out other devices
      </SubmitButton>
    </form>
  );
}
