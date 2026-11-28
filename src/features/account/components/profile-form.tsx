"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { updateProfileAction } from "../actions";

export function ProfileForm({ fullName, phone }: { fullName: string; phone: string | null }) {
  const [state, action] = useActionState(updateProfileAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <TextField
        label="Full name"
        name="fullName"
        autoComplete="name"
        required
        defaultValue={state.values?.fullName ?? fullName}
        errors={state.fieldErrors?.fullName}
      />
      <TextField
        label="Contact phone number (optional)"
        name="phone"
        type="tel"
        autoComplete="tel"
        hint="For example 0712 345 678."
        defaultValue={state.values?.phone ?? phone ?? ""}
        errors={state.fieldErrors?.phone}
      />
      <SubmitButton pendingLabel="Saving profile">Save profile</SubmitButton>
    </form>
  );
}
