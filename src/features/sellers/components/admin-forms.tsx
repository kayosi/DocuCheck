"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import {
  decideRateAction,
  reinstateSellerAction,
  reviewApplicationAction,
  setRateAction,
  suspendSellerAction,
} from "../admin-actions";
import { CheckTypeSelect } from "./rate-forms";

function DecisionButtons({ approve, reject }: { approve: string; reject: string }) {
  return (
    <div className="flex flex-wrap gap-3">
      <SubmitButton name="decision" value="approve" pendingLabel="Approving">
        {approve}
      </SubmitButton>
      <SubmitButton name="decision" value="reject" variant="secondary" pendingLabel="Rejecting">
        {reject}
      </SubmitButton>
    </div>
  );
}

export function ReviewApplicationForm({ applicationId }: { applicationId: string }) {
  const [state, action] = useActionState(reviewApplicationAction, idleState);
  return (
    <form action={action} className="max-w-xl space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="applicationId" value={applicationId} />
      <TextAreaField
        label="Note to the applicant"
        name="note"
        rows={3}
        maxLength={1000}
        hint="Required when rejecting. The applicant can read it."
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
      />
      <DecisionButtons approve="Approve application" reject="Reject application" />
    </form>
  );
}

export function RateDecisionForm({ rateId }: { rateId: string }) {
  const [state, action] = useActionState(decideRateAction, idleState);
  return (
    <form action={action} className="max-w-xl space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="rateId" value={rateId} />
      <TextField
        label="Note to the checker"
        name="note"
        maxLength={1000}
        hint="Required when rejecting."
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
      />
      <DecisionButtons approve="Approve rate" reject="Reject rate" />
    </form>
  );
}

export function SetRateForm({
  sellerId,
  checkTypes,
}: {
  sellerId: string;
  checkTypes: { id: string; name: string }[];
}) {
  const [state, action] = useActionState(setRateAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="sellerId" value={sellerId} />
      <CheckTypeSelect
        checkTypes={checkTypes}
        value={state.values?.serviceTypeId}
        errors={state.fieldErrors?.serviceTypeId}
      />
      <TextField
        label="Rate paid to this checker (KES)"
        name="rate"
        inputMode="decimal"
        required
        hint="Applies immediately and replaces any proposal waiting for this check type."
        defaultValue={state.values?.rate}
        errors={state.fieldErrors?.rate}
      />
      <TextField
        label="Note to the checker (optional)"
        name="note"
        maxLength={1000}
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton pendingLabel="Setting rate">Set approved rate</SubmitButton>
    </form>
  );
}

export function SuspensionForm({ sellerId, suspended }: { sellerId: string; suspended: boolean }) {
  const [state, action] = useActionState(
    suspended ? reinstateSellerAction : suspendSellerAction,
    idleState,
  );
  return (
    <form action={action} className="max-w-xl space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="sellerId" value={sellerId} />
      <TextAreaField
        label={suspended ? "Reason for reinstating" : "Reason for suspending"}
        name="note"
        required
        rows={3}
        maxLength={1000}
        hint={
          suspended
            ? "Recorded in the audit log."
            : "The checker can read this. It is also recorded in the audit log."
        }
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton
        variant={suspended ? "primary" : "danger"}
        pendingLabel={suspended ? "Reinstating" : "Suspending"}
      >
        {suspended ? "Reinstate checker" : "Suspend checker"}
      </SubmitButton>
    </form>
  );
}
