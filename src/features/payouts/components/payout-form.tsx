"use client";

import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SelectField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";
import { formatKes } from "@/lib/money";

import { recordPayoutAction } from "../actions";
import { PAYOUT_METHODS } from "../schemas";

export function RecordPayout({
  sellerId,
  sellerName,
  payableCents,
}: {
  sellerId: string;
  sellerName: string;
  payableCents: number;
}) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(recordPayoutAction, idleState);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        Record payout
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title={`Record a payout to ${sellerName}`}>
        <form action={action} className="space-y-4" noValidate>
          <p>
            Pay {formatKes(payableCents)} outside this site first, then record it here. It covers
            every payable earning of this checker. Earnings on hold are not included.
          </p>
          <FormMessage state={state} />
          <input type="hidden" name="sellerId" value={sellerId} />
          <input type="hidden" name="expectedCents" value={payableCents} />
          <SelectField
            label="How you paid"
            name="method"
            defaultValue={state.values?.method ?? ""}
            errors={state.fieldErrors?.method}
            required
          >
            <option value="">Choose</option>
            {Object.entries(PAYOUT_METHODS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </SelectField>
          <TextField
            label="Transaction reference"
            name="reference"
            maxLength={200}
            required
            hint="Used once only, so the same payout cannot be recorded twice."
            defaultValue={state.values?.reference}
            errors={state.fieldErrors?.reference}
          />
          <TextField
            label="Note (optional)"
            name="note"
            maxLength={500}
            defaultValue={state.values?.note}
            errors={state.fieldErrors?.note}
          />
          <div className="flex flex-wrap gap-3">
            <SubmitButton pendingLabel="Recording">Record payout</SubmitButton>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
