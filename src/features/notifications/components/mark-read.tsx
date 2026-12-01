"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { markNotificationsReadAction } from "../actions";

export function MarkRead({ upTo }: { upTo: string }) {
  const [state, action] = useActionState(markNotificationsReadAction, idleState);
  return (
    <form action={action} className="space-y-2">
      {state.status === "error" ? <FormMessage state={state} /> : null}
      <input type="hidden" name="upTo" value={upTo} />
      <SubmitButton variant="secondary" size="sm" pendingLabel="Marking">
        Mark all as read
      </SubmitButton>
    </form>
  );
}
