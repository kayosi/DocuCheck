"use client";

import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { cancelOrderAction } from "../actions";

export function CancelOrder({ orderId, reference }: { orderId: string; reference: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(cancelOrderAction, idleState);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Cancel order
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Cancel order ${reference}?`}>
        <form action={action} className="space-y-4">
          <p>
            This cannot be undone. If you have already sent money for this order, do not
            cancel it.
          </p>
          <FormMessage state={state} />
          <input type="hidden" name="orderId" value={orderId} />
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
