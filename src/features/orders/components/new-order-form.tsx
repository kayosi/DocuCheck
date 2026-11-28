"use client";

import { startTransition, useActionState, useState, type FormEvent } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { useHydrated } from "@/components/forms/use-hydrated";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { TextAreaField } from "@/components/ui/field";
import { REPORT_KIND_LABELS, type ReportKind } from "@/features/catalog/reports";
import {
  DocumentUploader,
  type UploadedDocument,
} from "@/features/documents/components/document-uploader";
import { formatTurnaround } from "@/features/pricing/rules";
import { idleState } from "@/lib/action-state";
import { cn } from "@/lib/cn";

import { placeOrderAction } from "../actions";
import { EVIDENCE_NOTE_MAX } from "../rules";

export type OrderableCheck = {
  id: string;
  name: string;
  description: string;
  requiredKinds: ReportKind[];
  /** Amounts are worked out and formatted on the server. */
  options: { priceId: string; minutes: number; kes: string; usdt: string }[];
};

const CHOICE = cn(
  "flex cursor-pointer items-start gap-3 rounded-control border border-line-strong p-3",
  "has-checked:border-brand has-checked:bg-brand-soft hover:bg-subtle",
);

export function NewOrderForm({
  checks,
  exchangeRateId,
  rateLabel,
  apiKey,
}: {
  checks: OrderableCheck[];
  exchangeRateId: number;
  rateLabel: string;
  apiKey: string;
}) {
  const [state, action, pending] = useActionState(placeOrderAction, idleState);
  const [document, setDocument] = useState<UploadedDocument | null>(null);
  const [uploading, setUploading] = useState(false);
  const [checkId, setCheckId] = useState(checks.length === 1 ? checks[0]!.id : "");
  const [minutes, setMinutes] = useState<number | null>(null);
  const [screenshot, setScreenshot] = useState(false);
  const [note, setNote] = useState("");
  // A file or choice made before the page is ready would be silently lost.
  const ready = useHydrated();

  const check = checks.find((c) => c.id === checkId);
  // Looked up by deadline, so a refreshed price list updates the amount shown.
  const option = check?.options.find((o) => o.minutes === minutes);
  const includesScreenshot = check?.requiredKinds.includes("screenshot") ?? false;
  const missing = !document
    ? "Upload your document to continue."
    : !check
      ? "Choose a check type to continue."
      : !option
        ? "Choose a deadline to continue."
        : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || uploading || missing) return;
    const data = new FormData(event.currentTarget);
    // Dispatched by hand so a refusal does not clear the buyer's choices.
    startTransition(() => action(data));
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      inert={!ready}
      className="grid gap-6 inert:opacity-60 lg:grid-cols-[minmax(0,1fr)_20rem]"
    >
      <div className="space-y-6">
        <Card>
          <CardHeader title="Your document" />
          <CardBody>
            <DocumentUploader
              apiKey={apiKey}
              value={document}
              onChange={setDocument}
              onBusyChange={setUploading}
            />
          </CardBody>
        </Card>

        <Card>
          <CardBody>
            <fieldset>
              <legend className="font-serif text-lg font-semibold">Check type</legend>
              <div className="mt-4 grid gap-3">
                {checks.map((item) => (
                  <label key={item.id} className={CHOICE}>
                    <input
                      type="radio"
                      name="checkType"
                      value={item.id}
                      checked={item.id === checkId}
                      onChange={() => setCheckId(item.id)}
                      className="mt-1 size-5 shrink-0 accent-brand"
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold">{item.name}</span>
                      {item.description ? (
                        <span className="block text-sm break-words text-ink-muted">
                          {item.description}
                        </span>
                      ) : null}
                      <span className="mt-1 block text-sm text-ink-muted">
                        You receive:{" "}
                        {item.requiredKinds.map((kind) => REPORT_KIND_LABELS[kind]).join(", ")}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </CardBody>
        </Card>

        <Card>
          <CardBody>
            <fieldset>
              <legend className="font-serif text-lg font-semibold">Deadline</legend>
              <p className="mt-1 text-sm text-ink-muted">
                The time starts when you place the order, so pay straight away.
              </p>
              {check ? (
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {check.options.map((item) => (
                    <label key={item.minutes} className={CHOICE}>
                      <input
                        type="radio"
                        name="turnaround"
                        value={item.minutes}
                        checked={item.minutes === minutes}
                        onChange={() => setMinutes(item.minutes)}
                        className="mt-1 size-5 shrink-0 accent-brand"
                      />
                      <span>
                        <span className="block font-semibold">
                          Within {formatTurnaround(item.minutes)}
                        </span>
                        <span className="block text-sm tabular-nums">{item.kes}</span>
                      </span>
                    </label>
                  ))}
                </div>
              ) : (
                <p className="mt-4 text-sm">Choose a check type to see deadlines and prices.</p>
              )}
            </fieldset>
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Extra evidence" description="Optional." />
          <CardBody className="space-y-4">
            <label className="flex min-h-11 items-start gap-3">
              <input
                type="checkbox"
                name="requiresScreenshot"
                checked={includesScreenshot || screenshot}
                disabled={includesScreenshot}
                onChange={(event) => setScreenshot(event.target.checked)}
                className="mt-1 size-5 shrink-0 accent-brand"
              />
              <span>
                <span className="block font-semibold">Require a screenshot</span>
                <span className="block text-sm text-ink-muted">
                  {includesScreenshot
                    ? "This check type already includes a screenshot."
                    : "The checker cannot deliver without one."}
                </span>
              </span>
            </label>
            <TextAreaField
              label="Instructions about evidence"
              name="evidenceNote"
              rows={3}
              maxLength={EVIDENCE_NOTE_MAX}
              hint="For example, what the screenshot should show. Your checker can read this, so leave out personal details."
              value={note}
              onChange={(event) => setNote(event.target.value)}
              errors={state.fieldErrors?.evidenceNote}
            />
          </CardBody>
        </Card>
      </div>

      <div>
        <Card className="lg:sticky lg:top-6">
          <CardHeader title="Your order" />
          <CardBody className="space-y-4">
            <div aria-live="polite">
              {option ? (
                <>
                  <p className="text-3xl font-semibold tabular-nums">{option.kes}</p>
                  <p className="tabular-nums">or {option.usdt}</p>
                  <p className="mt-1 text-sm text-ink-muted">{rateLabel}</p>
                </>
              ) : (
                <p className="text-sm text-ink-muted">
                  The price appears when you choose a check type and deadline.
                </p>
              )}
            </div>
            {check && option ? (
              <p className="border-t border-line pt-4 text-sm">
                {check.name}, due {formatTurnaround(option.minutes)} after you place the order.
              </p>
            ) : null}
            <FormMessage state={state} />
            {state.fieldErrors?.uploadId ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {state.fieldErrors.uploadId.join(". ")}
              </p>
            ) : null}
            <input type="hidden" name="uploadId" value={document?.uploadId ?? ""} />
            <input type="hidden" name="priceId" value={option?.priceId ?? ""} />
            <input type="hidden" name="exchangeRateId" value={exchangeRateId} />
            <Button
              type="submit"
              className="w-full"
              disabled={pending || uploading || missing !== null}
              aria-describedby="order-next-step"
            >
              {pending ? "Placing order" : "Place order"}
            </Button>
            <p id="order-next-step" className="text-sm text-ink-muted">
              {missing ?? "Payment instructions appear on the next page."}
            </p>
          </CardBody>
        </Card>
      </div>
    </form>
  );
}
