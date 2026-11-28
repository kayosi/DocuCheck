"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { createCheckTypeAction, setCheckTypeActiveAction } from "../actions";
import { REPORT_KIND_LABELS, REPORT_KINDS } from "../reports";

export function CreateCheckTypeForm() {
  const [state, action] = useActionState(createCheckTypeAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-xl space-y-4" noValidate>
      <FormMessage state={state} />
      <TextField
        label="Name"
        name="name"
        required
        maxLength={80}
        hint="Do not use another company's product or brand name."
        defaultValue={values?.name}
        errors={state.fieldErrors?.name}
      />
      <TextAreaField
        label="Description (optional)"
        name="description"
        rows={3}
        maxLength={500}
        defaultValue={values?.description}
        errors={state.fieldErrors?.description}
      />
      <fieldset>
        <legend className="text-sm font-semibold">Files the checker must upload</legend>
        <p className="mt-1 text-sm text-ink-muted">This cannot be changed later.</p>
        {REPORT_KINDS.map((kind) => (
          <label key={kind} className="flex min-h-11 items-center gap-3">
            <input
              key={values?.[kind] ?? ""}
              type="checkbox"
              name={kind}
              defaultChecked={values?.[kind] === "on"}
              className="size-5 accent-brand"
            />
            {REPORT_KIND_LABELS[kind]}
          </label>
        ))}
        {state.fieldErrors?.required ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {state.fieldErrors.required.join(". ")}
          </p>
        ) : null}
      </fieldset>
      <SubmitButton pendingLabel="Adding">Add check type</SubmitButton>
    </form>
  );
}

export function CheckTypeToggle({
  serviceTypeId,
  name,
  isActive,
}: {
  serviceTypeId: string;
  name: string;
  isActive: boolean;
}) {
  const [state, action] = useActionState(setCheckTypeActiveAction, idleState);
  return (
    <form action={action} className="space-y-2">
      {state.status === "error" ? <FormMessage state={state} /> : null}
      <input type="hidden" name="serviceTypeId" value={serviceTypeId} />
      <input type="hidden" name="active" value={String(!isActive)} />
      <SubmitButton
        variant="secondary"
        size="sm"
        pendingLabel="Saving"
        aria-label={`${isActive ? "Retire" : "Restore"} ${name}`}
      >
        {isActive ? "Retire" : "Restore"}
      </SubmitButton>
    </form>
  );
}
