"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { withdrawApplicationAction } from "../actions";

export function WithdrawForm() {
  const [state, action] = useActionState(withdrawApplicationAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <p className="text-sm text-ink-muted">
        To change anything, withdraw this application and send a new one.
      </p>
      <SubmitButton variant="secondary" pendingLabel="Withdrawing">
        Withdraw application
      </SubmitButton>
    </form>
  );
}
