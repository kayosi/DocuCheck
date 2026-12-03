"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField, TextAreaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { recordFileScanAction } from "./actions";

export function ScanForm({ kind, itemId }: { kind: string; itemId: string }) {
  const [state, action] = useActionState(recordFileScanAction, idleState);
  return (
    <form action={action} className="space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="itemId" value={itemId} />
      <SelectField
        label="Result of your scan"
        name="result"
        defaultValue=""
        errors={state.fieldErrors?.result}
      >
        <option value="" disabled>
          Choose
        </option>
        <option value="clean">Clean</option>
        <option value="infected">Unsafe</option>
      </SelectField>
      <TextAreaField
        label="Note"
        name="note"
        rows={2}
        maxLength={500}
        errors={state.fieldErrors?.note}
        hint="Which scanner you used. Recorded in the audit log."
      />
      <SubmitButton pendingLabel="Saving">Record scan</SubmitButton>
    </form>
  );
}
