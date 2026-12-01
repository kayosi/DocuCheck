"use client";

import { useRouter } from "next/navigation";
import { useActionState, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Button } from "@/components/ui/button";
import { DetailList } from "@/components/ui/detail-list";
import { Dialog } from "@/components/ui/dialog";
import { SelectField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { idleState } from "@/lib/action-state";
import { formatDateTime, formatMinutes } from "@/lib/dates";

import { bookJobAction } from "../actions";
import { defaultChoice, deliveryChoices, longestDelivery, MISSED_DEADLINE_LIMIT } from "../rules";

type BookJobProps = {
  orderId: string;
  reference: string;
  rateId: string;
  /** Already formatted for display. */
  earnings: string;
  service: string;
  reports: string;
  buyerDeadline: string;
  usualMinutes: number | null;
};

export function BookJob(props: BookJobProps) {
  const router = useRouter();
  // The moment the dialog was opened, which the offered times are based on.
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [state, action] = useActionState(bookJobAction, idleState);

  const close = () => {
    setOpenedAt(null);
    // After a refusal the list is out of date; the message has now been read.
    if (state.status === "error") router.refresh();
  };

  return (
    <>
      <Button onClick={() => setOpenedAt(Date.now())} aria-haspopup="dialog">
        Book<span className="sr-only"> order {props.reference}</span>
      </Button>
      <Dialog open={openedAt !== null} onClose={close} title={`Book ${props.reference}?`}>
        {openedAt !== null ? (
          <Confirmation {...props} openedAt={openedAt} action={action} state={state} onCancel={close} />
        ) : null}
      </Dialog>
    </>
  );
}

function Confirmation({
  orderId,
  rateId,
  earnings,
  service,
  reports,
  buyerDeadline,
  usualMinutes,
  openedAt,
  action,
  state,
  onCancel,
}: BookJobProps & {
  openedAt: number;
  action: (formData: FormData) => void;
  state: typeof idleState;
  onCancel: () => void;
}) {
  const choices = deliveryChoices(longestDelivery(buyerDeadline, openedAt), usualMinutes);
  const initial = Number(state.values?.minutes) || defaultChoice(choices, usualMinutes);
  const [minutes, setMinutes] = useState(initial);

  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <DetailList
        items={[
          { label: "Check", value: service },
          { label: "You upload", value: reports },
          { label: "You earn", value: <strong>{earnings}</strong> },
          { label: "Buyer's deadline (EAT)", value: formatDateTime(buyerDeadline) },
        ]}
      />
      {choices.length === 0 ? (
        <p className="font-semibold">There is no longer enough time to book this job.</p>
      ) : (
        <>
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="rateId" value={rateId} />
          <SelectField
            label="I will upload within"
            name="minutes"
            defaultValue={String(initial)}
            onChange={(event) => setMinutes(Number(event.target.value))}
            errors={state.fieldErrors?.minutes}
            hint={
              minutes
                ? `Due by about ${formatDateTime(new Date(openedAt + minutes * 60_000))} EAT if you confirm now.`
                : undefined
            }
          >
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {formatMinutes(choice)}
              </option>
            ))}
          </SelectField>
          <p className="text-sm text-ink-muted">
            If you miss this time, the job is taken back and the miss is recorded.{" "}
            {MISSED_DEADLINE_LIMIT} misses in one day suspend your account.
          </p>
        </>
      )}
      <div className="flex flex-wrap gap-3">
        {choices.length > 0 ? (
          <SubmitButton pendingLabel="Booking">Confirm booking</SubmitButton>
        ) : null}
        <Button variant="secondary" onClick={onCancel}>
          Not now
        </Button>
      </div>
    </form>
  );
}
