"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField, TextAreaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import {
  closeClaimAction,
  rejectCorrectionAction,
  reportProblemAction,
  requestHelpAction,
  resolveClaimAction,
  respondToClaimAction,
} from "../actions";
import { CLAIM_CATEGORY, HELP_CLAIM_CATEGORIES, ORDER_CLAIM_CATEGORIES } from "../status";

const SERIOUS_HINT =
  "Reports of fake reports or leaked documents are serious: the administrator is told at once and the checker is suspended while it is investigated.";

export function ReportProblemForm({ orderId, inWindow }: { orderId: string; inWindow: boolean }) {
  const [state, action] = useActionState(reportProblemAction, idleState);
  const categories = ORDER_CLAIM_CATEGORIES.filter(
    (category) => inWindow || category === "suspected_fake_report" || category === "privacy_leak",
  );
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <SelectField
        label="What is wrong?"
        name="category"
        defaultValue={state.values?.category ?? ""}
        errors={state.fieldErrors?.category}
        hint={SERIOUS_HINT}
      >
        <option value="" disabled>
          Choose
        </option>
        {categories.map((category) => (
          <option key={category} value={category}>
            {CLAIM_CATEGORY[category]}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label="Describe the problem"
        name="description"
        rows={4}
        maxLength={2000}
        defaultValue={state.values?.description}
        errors={state.fieldErrors?.description}
        hint="No phone numbers, email addresses or links."
      />
      <SubmitButton pendingLabel="Sending">Report problem</SubmitButton>
    </form>
  );
}

export function HelpForm({ orders }: { orders: { id: string; reference: string }[] }) {
  const [state, action] = useActionState(requestHelpAction, idleState);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <SelectField
        label="What do you need help with?"
        name="category"
        defaultValue={state.values?.category ?? ""}
        errors={state.fieldErrors?.category}
      >
        <option value="" disabled>
          Choose
        </option>
        {HELP_CLAIM_CATEGORIES.map((category) => (
          <option key={category} value={category}>
            {CLAIM_CATEGORY[category]}
          </option>
        ))}
      </SelectField>
      <SelectField
        label="Order (optional)"
        name="orderId"
        defaultValue={state.values?.orderId ?? ""}
        errors={state.fieldErrors?.orderId}
        hint="A leaked document report needs an order."
      >
        <option value="">Not about one order</option>
        {orders.map((order) => (
          <option key={order.id} value={order.id}>
            {order.reference}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label="Describe what happened"
        name="description"
        rows={4}
        maxLength={2000}
        defaultValue={state.values?.description}
        errors={state.fieldErrors?.description}
      />
      <SubmitButton pendingLabel="Sending">Send to the administrator</SubmitButton>
    </form>
  );
}

export function AcceptCorrection({ orderId, claimId }: { orderId: string; claimId: string }) {
  const [state, action] = useActionState(closeClaimAction, idleState);
  return (
    <form action={action} className="space-y-3">
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="claimId" value={claimId} />
      <SubmitButton pendingLabel="Saving">The problem is fixed</SubmitButton>
    </form>
  );
}

export function RejectCorrection({ orderId, claimId }: { orderId: string; claimId: string }) {
  const [state, action] = useActionState(rejectCorrectionAction, idleState);
  return (
    <form action={action} className="space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="claimId" value={claimId} />
      <TextAreaField
        label="Still not right? Tell the administrator what is wrong"
        name="note"
        rows={3}
        maxLength={1000}
        errors={state.fieldErrors?.note}
      />
      <SubmitButton variant="secondary" pendingLabel="Sending">
        Send to the administrator
      </SubmitButton>
    </form>
  );
}

export function WithdrawReport({ orderId, claimId }: { orderId: string; claimId: string }) {
  const [state, action] = useActionState(closeClaimAction, idleState);
  return (
    <form action={action}>
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="claimId" value={claimId} />
      <SubmitButton variant="secondary" pendingLabel="Saving">
        Withdraw my report
      </SubmitButton>
    </form>
  );
}

export function SellerAnswer({
  orderId,
  claimId,
  label,
  button,
}: {
  orderId: string;
  claimId: string;
  label: string;
  button: string;
}) {
  const [state, action] = useActionState(respondToClaimAction, idleState);
  return (
    <form action={action} className="space-y-3" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="claimId" value={claimId} />
      <TextAreaField
        label={label}
        name="note"
        rows={3}
        maxLength={1000}
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
        hint="No phone numbers, email addresses or links."
      />
      <SubmitButton variant="secondary" pendingLabel="Sending">
        {button}
      </SubmitButton>
    </form>
  );
}

export type DecisionOption = { value: string; label: string };

export function ResolveClaimForm({
  claimId,
  options,
}: {
  claimId: string;
  options: DecisionOption[];
}) {
  const [state, action] = useActionState(resolveClaimAction, idleState);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <input type="hidden" name="claimId" value={claimId} />
      <SelectField
        label="Decision"
        name="action"
        defaultValue={state.values?.action ?? ""}
        errors={state.fieldErrors?.action}
      >
        <option value="" disabled>
          Choose
        </option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label="Note"
        name="note"
        rows={3}
        maxLength={1000}
        defaultValue={state.values?.note}
        errors={state.fieldErrors?.note}
        hint="Recorded in the audit log. The buyer and the checker can read it."
      />
      <SubmitButton pendingLabel="Saving">Record decision</SubmitButton>
    </form>
  );
}
