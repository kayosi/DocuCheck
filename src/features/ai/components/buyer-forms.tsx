"use client";

import { useActionState, useEffect, useRef } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import {
  deleteConversationAction,
  sendAiMessageAction,
  startConversationAction,
  subscribeAction,
} from "../actions";
import { MAX_MESSAGE_CHARS } from "../rules";

/** One form per rendered plan. The request id makes a double click harmless. */
export function BuyPlanForm({
  planId,
  priceCents,
  requestId,
  label,
}: {
  planId: string;
  priceCents: number;
  requestId: string;
  label: string;
}) {
  const [state, action] = useActionState(subscribeAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="planId" value={planId} />
      <input type="hidden" name="expectedPrice" value={priceCents} />
      <input type="hidden" name="requestId" value={requestId} />
      <SubmitButton pendingLabel="Subscribing">{label}</SubmitButton>
    </form>
  );
}

export function NewChatForm({ service }: { service: string }) {
  const [state, action] = useActionState(startConversationAction, idleState);
  return (
    <form action={action} className="space-y-2">
      <FormMessage state={state} />
      <input type="hidden" name="service" value={service} />
      <SubmitButton variant="secondary" pendingLabel="Starting">
        New chat
      </SubmitButton>
    </form>
  );
}

export function DeleteChatForm({
  conversationId,
  service,
}: {
  conversationId: string;
  service: string;
}) {
  const [state, action] = useActionState(deleteConversationAction, idleState);
  return (
    <form action={action} className="space-y-2">
      <FormMessage state={state} />
      <input type="hidden" name="conversationId" value={conversationId} />
      <input type="hidden" name="service" value={service} />
      <SubmitButton variant="secondary" size="sm" pendingLabel="Deleting">
        Delete this chat now
      </SubmitButton>
    </form>
  );
}

export function MessageComposer({
  conversationId,
  placeholder,
}: {
  conversationId: string;
  placeholder: string;
}) {
  const [state, action] = useActionState(sendAiMessageAction, idleState);
  const form = useRef<HTMLFormElement>(null);

  // A sent message empties the box. A failed one keeps the words for another try.
  useEffect(() => {
    if (state.status === "success") form.current?.reset();
  }, [state]);

  return (
    <form ref={form} action={action} className="space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="conversationId" value={conversationId} />
      <label htmlFor="ai-message" className="block text-sm font-semibold">
        Your message
      </label>
      <textarea
        id="ai-message"
        name="content"
        rows={4}
        required
        maxLength={MAX_MESSAGE_CHARS}
        placeholder={placeholder}
        defaultValue={state.status === "error" ? state.values?.content : undefined}
        aria-invalid={Boolean(state.fieldErrors?.content)}
        className="block w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-muted aria-[invalid=true]:border-danger"
      />
      {state.fieldErrors?.content ? (
        <p className="text-sm font-medium text-danger">{state.fieldErrors.content.join(". ")}</p>
      ) : null}
      <SubmitButton pendingLabel="Waiting for the answer. This can take up to a minute">
        Send
      </SubmitButton>
    </form>
  );
}
