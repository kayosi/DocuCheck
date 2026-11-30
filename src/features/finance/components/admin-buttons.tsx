"use client";

import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { TextAreaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { adminCancelOrderAction, checkProviderAction } from "../actions";

export function CheckProviderButton() {
  const [state, action] = useActionState(checkProviderAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <SubmitButton variant="secondary" pendingLabel="Checking Binance">
        Check Binance now
      </SubmitButton>
    </form>
  );
}

export function AdminCancelOrder({
  orderId,
  reference,
  refund,
}: {
  orderId: string;
  reference: string;
  /** What will happen to money already paid, in words. */
  refund: string;
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(adminCancelOrderAction, idleState);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Cancel this order
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Cancel order ${reference}?`}>
        <form action={action} className="space-y-4" noValidate>
          <p>This cannot be undone. {refund}</p>
          <FormMessage state={state} />
          <input type="hidden" name="orderId" value={orderId} />
          <TextAreaField
            label="Reason"
            name="reason"
            rows={3}
            maxLength={500}
            required
            hint="The buyer and any assigned checker see this. Do not mention prices or rates."
            defaultValue={state.values?.reason}
            errors={state.fieldErrors?.reason}
          />
          <div className="flex flex-wrap gap-3">
            <SubmitButton variant="danger" pendingLabel="Cancelling">
              Cancel order
            </SubmitButton>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Keep order
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
