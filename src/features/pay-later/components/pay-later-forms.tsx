"use client";

import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextAreaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import {
  declinePayLaterAction,
  requestPayLaterAction,
  setPayLaterAction,
  usePayLaterAction,
} from "../actions";

export function UsePayLaterForm({ orderId }: { orderId: string }) {
  const [state, action] = useActionState(usePayLaterAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <SubmitButton pendingLabel="Sending">Send to checkers, pay later</SubmitButton>
    </form>
  );
}

export function ApproveButton({ buyerId, label }: { buyerId: string; label: string }) {
  const [state, action] = useActionState(setPayLaterAction, idleState);
  return (
    <form action={action} className="space-y-2">
      <FormMessage state={state} />
      <input type="hidden" name="buyerId" value={buyerId} />
      <input type="hidden" name="action" value="approve" />
      <SubmitButton size="sm" pendingLabel="Saving">
        {label}
      </SubmitButton>
    </form>
  );
}

export function RevokeButton({ buyerId, buyerName }: { buyerId: string; buyerName: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(setPayLaterAction, idleState);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        Revoke
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Revoke pay later for ${buyerName}?`}>
        <form action={action} className="space-y-4" noValidate>
          <p>
            Their next orders must be paid before checkers see them. Orders already unpaid are
            still due.
          </p>
          <FormMessage state={state} />
          <input type="hidden" name="buyerId" value={buyerId} />
          <input type="hidden" name="action" value="revoke" />
          <TextAreaField
            label="Reason"
            name="reason"
            rows={3}
            maxLength={500}
            required
            hint="Kept in the audit log and shown to the buyer."
            errors={state.fieldErrors?.reason}
          />
          <div className="flex flex-wrap gap-3">
            <SubmitButton variant="danger" pendingLabel="Revoking">
              Revoke
            </SubmitButton>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Keep approval
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function RequestPayLaterForm() {
  const [state, action] = useActionState(requestPayLaterAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <SubmitButton variant="secondary" pendingLabel="Sending">
        Ask for pay later
      </SubmitButton>
    </form>
  );
}

export function DeclinePayLaterForm({ buyerId }: { buyerId: string }) {
  const [state, action] = useActionState(declinePayLaterAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-2" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="buyerId" value={buyerId} />
      <TextAreaField
        label="Reason the buyer will see"
        name="reason"
        rows={2}
        maxLength={500}
        required
        defaultValue={state.values?.reason}
        errors={state.fieldErrors?.reason}
      />
      <SubmitButton size="sm" variant="secondary" pendingLabel="Declining">
        Decline request
      </SubmitButton>
    </form>
  );
}
