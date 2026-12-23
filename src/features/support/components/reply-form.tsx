"use client";

import { useActionState, useTransition } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { TextAreaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { closeSupportAction, replySupportAction } from "../actions";
import { MAX_SUPPORT_MESSAGE } from "../rules";

export function ReplyForm({ conversationId, closed }: { conversationId: string; closed: boolean }) {
  const [state, action] = useActionState(replySupportAction, idleState);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-3">
      <form action={action} className="space-y-3" noValidate key={state.status === "success" ? "sent" : "draft"}>
        <FormMessage state={state} />
        <input type="hidden" name="conversationId" value={conversationId} />
        <TextAreaField
          label="Reply"
          name="body"
          rows={3}
          maxLength={MAX_SUPPORT_MESSAGE}
          required
          defaultValue={state.status === "error" ? state.values?.body : undefined}
          errors={state.fieldErrors?.body}
        />
        <SubmitButton pendingLabel="Sending">Send reply</SubmitButton>
      </form>
      {closed ? null : (
        <Button
          variant="secondary"
          disabled={pending}
          onClick={() => start(async () => void (await closeSupportAction(conversationId)))}
        >
          {pending ? "Closing" : "Close chat"}
        </Button>
      )}
    </div>
  );
}
