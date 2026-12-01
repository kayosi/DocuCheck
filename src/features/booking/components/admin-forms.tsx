"use client";

import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { SelectField, TextAreaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { recordScanAction, releaseOrderAction, setBookingAction } from "../actions";

export function BookingSwitch({ open }: { open: boolean }) {
  const [state, action] = useActionState(setBookingAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="open" value={String(!open)} />
      <SubmitButton variant={open ? "secondary" : "primary"} pendingLabel="Saving">
        {open ? "Pause booking" : "Open booking"}
      </SubmitButton>
    </form>
  );
}

export function ReleaseChecker({ orderId, reference }: { orderId: string; reference: string }) {
  const [open, setOpen] = useState(false);
  const [state, action] = useActionState(releaseOrderAction, idleState);
  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        Release checker
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Release the checker from ${reference}?`}
      >
        <form action={action} className="space-y-4" noValidate>
          <p>
            The order returns to the pool for a different checker. This is not counted as a
            missed deadline, and the buyer&apos;s deadline does not change.
          </p>
          <FormMessage state={state} />
          <input type="hidden" name="orderId" value={orderId} />
          <TextAreaField
            label="Reason"
            name="note"
            rows={3}
            maxLength={500}
            required
            hint="Kept in the audit log."
            defaultValue={state.values?.note}
            errors={state.fieldErrors?.note}
          />
          <div className="flex flex-wrap gap-3">
            <SubmitButton variant="danger" pendingLabel="Releasing">
              Release
            </SubmitButton>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Keep checker
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}

export function ScanResultForm({
  orderId,
  documentId,
}: {
  orderId: string;
  documentId: string;
}) {
  const [state, action] = useActionState(recordScanAction, idleState);
  return (
    <form action={action} className="max-w-xl space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="documentId" value={documentId} />
      <SelectField
        label="Result of your scan"
        name="result"
        defaultValue={state.values?.result ?? ""}
        errors={state.fieldErrors?.result}
        required
      >
        <option value="" disabled>
          Choose
        </option>
        <option value="clean">No threat found</option>
        <option value="infected">Threat found</option>
      </SelectField>
      <TextAreaField
        label="Scanner used and notes"
        name="note"
        rows={2}
        maxLength={500}
        required
        hint="Kept in the audit log. The result cannot be changed afterwards."
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Saving">Record scan result</SubmitButton>
    </form>
  );
}
