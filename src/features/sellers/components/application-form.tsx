"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";

import { submitApplicationAction } from "../actions";
import { rateFieldName } from "../rules";
import { DeliverySelect } from "./delivery-select";

type Props = {
  checkTypes: { id: string; name: string }[];
  defaultPhone: string;
};

export function ApplicationForm({ checkTypes, defaultPhone }: Props) {
  const [state, action] = useActionState(submitApplicationAction, idleState);
  const value = (name: string, fallback = "") => state.values?.[name] ?? fallback;
  const errors = (name: string) => state.fieldErrors?.[name];

  return (
    <form action={action} className="max-w-xl space-y-4" noValidate>
      <FormMessage state={state} />
      <TextAreaField
        label="Your document checking experience"
        name="experience"
        required
        maxLength={2000}
        rows={5}
        defaultValue={value("experience")}
        errors={errors("experience")}
      />
      <TextAreaField
        label="Checking tools you use"
        name="toolsDescription"
        required
        maxLength={1000}
        rows={3}
        hint="Only use tools whose terms allow you to check documents for other people."
        defaultValue={value("toolsDescription")}
        errors={errors("toolsDescription")}
      />
      <TextField
        label="Phone number"
        name="phone"
        type="tel"
        autoComplete="tel"
        required
        hint="For example 0712 345 678."
        defaultValue={value("phone", defaultPhone)}
        errors={errors("phone")}
      />
      <TextField
        label="Telegram username (optional)"
        name="telegramUsername"
        autoCapitalize="none"
        spellCheck={false}
        defaultValue={value("telegramUsername")}
        errors={errors("telegramUsername")}
      />
      <DeliverySelect value={value("deliveryMinutes")} errors={errors("deliveryMinutes")} />

      <fieldset className="space-y-4 border-t border-line pt-4">
        <legend className="float-left w-full font-semibold">Your proposed rates</legend>
        <p className="clear-left text-sm text-ink-muted">
          What you want to be paid for each check, in KES. Fill in only the checks you offer. The
          administrator approves each rate before it applies.
        </p>
        {errors("rates") ? (
          <p role="alert" className="text-sm font-medium text-danger">
            {errors("rates")!.join(". ")}
          </p>
        ) : null}
        {checkTypes.map((type) => (
          <TextField
            key={type.id}
            label={`${type.name} (KES)`}
            name={rateFieldName(type.id)}
            inputMode="decimal"
            defaultValue={value(rateFieldName(type.id))}
            errors={errors(rateFieldName(type.id))}
          />
        ))}
      </fieldset>

      <SubmitButton pendingLabel="Sending application">Send application</SubmitButton>
    </form>
  );
}
