"use client";

import { useActionState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { CheckTypeSelect } from "@/features/sellers/components/rate-forms";
import { idleState } from "@/lib/action-state";

import {
  retireBuyerPriceAction,
  retirePaymentMethodAction,
  setBuyerPriceAction,
  setExchangeRateAction,
  setPaymentMethodAction,
} from "../actions";
import { formatTurnaround, TURNAROUND_OPTIONS } from "../rules";

export function ExchangeRateForm() {
  const [state, action] = useActionState(setExchangeRateAction, idleState);
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <TextField
        label="New rate (KES per 1 USDT)"
        name="kesPerUsdt"
        inputMode="decimal"
        required
        defaultValue={state.values?.kesPerUsdt}
        errors={state.fieldErrors?.kesPerUsdt}
      />
      <SubmitButton pendingLabel="Saving">Save exchange rate</SubmitButton>
    </form>
  );
}

export function BuyerPriceForm({ checkTypes }: { checkTypes: { id: string; name: string }[] }) {
  const [state, action] = useActionState(setBuyerPriceAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <CheckTypeSelect
        checkTypes={checkTypes}
        value={values?.serviceTypeId}
        errors={state.fieldErrors?.serviceTypeId}
      />
      <SelectField
        key={values?.turnaroundMinutes ?? ""}
        label="Delivery time"
        name="turnaroundMinutes"
        required
        defaultValue={values?.turnaroundMinutes ?? ""}
        errors={state.fieldErrors?.turnaroundMinutes}
      >
        <option value="" disabled>
          Choose a delivery time
        </option>
        {TURNAROUND_OPTIONS.map((minutes) => (
          <option key={minutes} value={minutes}>
            {formatTurnaround(minutes)}
          </option>
        ))}
      </SelectField>
      <TextField
        label="Buyer price (KES)"
        name="price"
        inputMode="decimal"
        required
        hint="Replaces the current price for this check and delivery time. Existing orders keep theirs."
        defaultValue={values?.price}
        errors={state.fieldErrors?.price}
      />
      <SubmitButton pendingLabel="Saving">Save price</SubmitButton>
    </form>
  );
}

export function PaymentMethodForm() {
  const [state, action] = useActionState(setPaymentMethodAction, idleState);
  const values = state.status === "error" ? state.values : undefined;
  return (
    <form action={action} className="max-w-md space-y-4" noValidate>
      <FormMessage state={state} />
      <SelectField
        key={values?.currency ?? ""}
        label="Currency"
        name="currency"
        required
        defaultValue={values?.currency ?? ""}
        errors={state.fieldErrors?.currency}
      >
        <option value="" disabled>
          Choose a currency
        </option>
        <option value="KES">KES</option>
        <option value="USDT">USDT</option>
      </SelectField>
      <TextField
        label="Name shown to buyers"
        name="name"
        required
        maxLength={80}
        defaultValue={values?.name}
        errors={state.fieldErrors?.name}
      />
      <TextField
        label="Send money to"
        name="receiver"
        required
        maxLength={200}
        autoComplete="off"
        hint="The exact number, ID or address that receives payments. Check it carefully."
        defaultValue={values?.receiver}
        errors={state.fieldErrors?.receiver}
      />
      <SelectField
        key={`provider-${values?.provider ?? ""}`}
        label="How payments to it are checked"
        name="provider"
        required
        defaultValue={values?.provider ?? "manual"}
        errors={state.fieldErrors?.provider}
        hint="Choose Binance Pay only for USDT sent to your numeric Binance ID. See the Payments page for the checking mode."
      >
        <option value="manual">By me, from my own account</option>
        <option value="binance_pay">Binance Pay history</option>
      </SelectField>
      <TextAreaField
        label="Instructions (optional)"
        name="instructions"
        rows={3}
        maxLength={1000}
        hint="Include the network for a crypto address. Never put passwords or keys here."
        defaultValue={values?.instructions}
        errors={state.fieldErrors?.instructions}
      />
      <SubmitButton pendingLabel="Saving">Save payment details</SubmitButton>
    </form>
  );
}

export function WithdrawPriceButton({ priceId, label }: { priceId: string; label: string }) {
  const [state, action] = useActionState(retireBuyerPriceAction, idleState);
  return (
    <form action={action} className="space-y-2">
      <FormMessage state={state} />
      <input type="hidden" name="priceId" value={priceId} />
      <SubmitButton
        variant="secondary"
        size="sm"
        pendingLabel="Withdrawing"
        aria-label={`Withdraw the price for ${label}`}
      >
        Withdraw
      </SubmitButton>
    </form>
  );
}

export function RemoveMethodButton({ methodId, name }: { methodId: string; name: string }) {
  const [state, action] = useActionState(retirePaymentMethodAction, idleState);
  return (
    <form action={action} className="space-y-2">
      <FormMessage state={state} />
      <input type="hidden" name="methodId" value={methodId} />
      <SubmitButton
        variant="secondary"
        size="sm"
        pendingLabel="Removing"
        aria-label={`Remove ${name}`}
      >
        Remove
      </SubmitButton>
    </form>
  );
}
