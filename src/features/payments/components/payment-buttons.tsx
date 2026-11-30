"use client";

import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { applyCreditAction, recheckPaymentAction, withdrawPaymentAction } from "../actions";

type Ref = { orderId: string; paymentId: string };

const hidden = ({ orderId, paymentId }: Ref) => (
  <>
    <input type="hidden" name="orderId" value={orderId} />
    <input type="hidden" name="paymentId" value={paymentId} />
  </>
);

export function RecheckButton(ref: Ref) {
  const [state, action] = useActionState(recheckPaymentAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      {hidden(ref)}
      <SubmitButton pendingLabel="Checking">Check again</SubmitButton>
    </form>
  );
}

export function WithdrawPayment(ref: Ref) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(withdrawPaymentAction, idleState);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        I entered the wrong ID
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Withdraw this transaction ID?">
        <form action={action} className="space-y-4">
          <p>
            Use this only to correct a mistake. Do not send money again: enter the right ID
            afterwards.
          </p>
          <FormMessage state={state} />
          {hidden(ref)}
          <div className="flex flex-wrap gap-3">
            <SubmitButton variant="danger" pendingLabel="Withdrawing">
              Withdraw ID
            </SubmitButton>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Keep it
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function ApplyCreditForm({
  orderId,
  amountCents,
  label,
}: {
  orderId: string;
  amountCents: number;
  label: string;
}) {
  const [state, action] = useActionState(applyCreditAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="amountCents" value={amountCents} />
      <SubmitButton pendingLabel="Applying">{label}</SubmitButton>
    </form>
  );
}
