"use client";

import { startTransition, useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { useHydrated } from "@/components/forms/use-hydrated";
import { Button } from "@/components/ui/button";
import { SelectField, TextField } from "@/components/ui/field";
import { idleState } from "@/lib/action-state";

import { submitPaymentAction } from "../actions";
import { EvidenceUploader, type Evidence } from "./evidence-uploader";

export type PaymentChoice = { requestId: string; label: string };

export function SubmitPaymentForm({
  orderId,
  choices,
  apiKey,
}: {
  orderId: string;
  /** The ways the buyer may have paid. */
  choices: PaymentChoice[];
  apiKey: string;
}) {
  const [state, action, pending] = useActionState(submitPaymentAction, idleState);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [uploading, setUploading] = useState(false);
  const hydrated = useHydrated();
  const only = choices.length === 1 ? choices[0]!.requestId : "";
  const [requestId, setRequestId] = useState(only);
  const [transactionId, setTransactionId] = useState("");
  // The instructions can change while this page is open.
  const selected = choices.some((c) => c.requestId === requestId) ? requestId : only;

  return (
    <form
      className="max-w-lg space-y-4"
      noValidate
      inert={!hydrated}
      onSubmit={(event) => {
        event.preventDefault();
        if (pending || uploading) return;
        const data = new FormData(event.currentTarget);
        // Dispatched by hand so that a refused submission keeps what was entered.
        startTransition(() => action(data));
      }}
    >
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <SelectField
        label="How you paid"
        name="requestId"
        required
        value={selected}
        onChange={(event) => setRequestId(event.target.value)}
        errors={state.fieldErrors?.requestId}
      >
        <option value="" disabled>
          Choose how you paid
        </option>
        {choices.map((choice) => (
          <option key={choice.requestId} value={choice.requestId}>
            {choice.label}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Transaction ID"
        name="transactionId"
        required
        maxLength={128}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        hint="Copy it from your payment receipt, for example from the transaction details in your app."
        value={transactionId}
        onChange={(event) => setTransactionId(event.target.value)}
        errors={state.fieldErrors?.transactionId}
      />
      <input type="hidden" name="evidenceUploadId" value={evidence?.uploadId ?? ""} />
      <EvidenceUploader
        orderId={orderId}
        apiKey={apiKey}
        value={evidence}
        onChange={setEvidence}
        onBusyChange={setUploading}
      />
      <Button type="submit" disabled={pending || uploading} aria-live="polite">
        {pending ? "Sending" : uploading ? "Waiting for the screenshot" : "Send transaction ID"}
      </Button>
    </form>
  );
}
