"use client";

import { FileCheck2, FileUp } from "lucide-react";
import { useActionState, useEffect, useRef, useState } from "react";

import { FormMessage } from "@/components/forms/form-message";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { TextAreaField } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { formatBytes } from "@/features/documents/rules";
import { sendFile } from "@/features/documents/send-file";
import { idleState } from "@/lib/action-state";

import { finishReportUploadAction, startReportUploadAction, submitReportsAction } from "../actions";
import {
  REPORT_ACCEPT,
  REPORT_KIND_LABEL,
  reportProblem,
  reportTypeFor,
  type ReportKind,
} from "../rules";

type Slot =
  | { step: "empty" }
  | { step: "sending"; name: string; percent: number }
  | { step: "checking"; name: string }
  | { step: "ready"; name: string; size: number }
  | { step: "failed"; message: string };

/**
 * One upload field per required file. Each goes straight to private storage and
 * is inspected by the server; the checker then submits them together, and
 * nothing reaches the buyer until the whole set has passed.
 */
export function ReportSubmission({
  orderId,
  apiKey,
  kinds,
  correction,
}: {
  orderId: string;
  /** The public (publishable) Supabase key. */
  apiKey: string;
  kinds: ReportKind[];
  /** Replacing files after a complaint: at least one is needed, not all. */
  correction: boolean;
}) {
  const [slots, setSlots] = useState<Record<string, Slot>>({});
  const [state, action] = useActionState(submitReportsAction, idleState);
  const controllers = useRef<Record<string, AbortController>>({});

  useEffect(() => {
    const current = controllers.current;
    return () => Object.values(current).forEach((controller) => controller.abort());
  }, []);

  const set = (kind: string, slot: Slot) => setSlots((all) => ({ ...all, [kind]: slot }));
  const busy = Object.values(slots).some((s) => s.step === "sending" || s.step === "checking");
  const ready = kinds.filter((kind) => slots[kind]?.step === "ready").length;
  const complete = correction ? ready > 0 : ready === kinds.length;

  async function upload(kind: ReportKind, file: File) {
    const fail = (message: string) => set(kind, { step: "failed", message });
    const problem = reportProblem(kind, file.name, file.size);
    if (problem) return fail(problem);
    const controller = new AbortController();
    controllers.current[kind] = controller;
    set(kind, { step: "sending", name: file.name, percent: 0 });
    try {
      const ticket = await startReportUploadAction({
        orderId,
        kind,
        name: file.name,
        size: file.size,
      });
      if (!ticket.ok) return fail(ticket.message);
      await sendFile({
        url: ticket.data.uploadUrl,
        file,
        type: reportTypeFor(kind, file.name)!,
        apiKey,
        headers: ticket.data.headers,
        signal: controller.signal,
        onProgress: (percent) => set(kind, { step: "sending", name: file.name, percent }),
      });
      set(kind, { step: "checking", name: file.name });
      const result = await finishReportUploadAction(ticket.data.uploadId);
      if (!result.ok) return fail(result.message);
      if (!result.data.accepted) return fail(result.data.reason);
      set(kind, { step: "ready", name: file.name, size: file.size });
    } catch {
      if (controller.signal.aborted) set(kind, { step: "empty" });
      else fail("The upload did not finish. Check your connection and try again.");
    }
  }

  return (
    <form action={action} className="space-y-5" noValidate>
      <input type="hidden" name="orderId" value={orderId} />
      <ul className="space-y-3">
        {kinds.map((kind) => (
          <li key={kind}>
            <Slot
              kind={kind}
              slot={slots[kind] ?? { step: "empty" }}
              onFile={(file) => void upload(kind, file)}
              onStop={() => controllers.current[kind]?.abort()}
            />
          </li>
        ))}
      </ul>
      <TextAreaField
        label="Note for the buyer (optional)"
        name="note"
        rows={2}
        maxLength={1000}
        hint="No phone numbers, email addresses or links."
      />
      <FormMessage state={state} />
      {!complete ? (
        <p className="text-sm text-ink-muted" role="status">
          {correction
            ? "Upload at least one corrected file to continue."
            : `${ready} of ${kinds.length} files added. Add every file to continue.`}
        </p>
      ) : null}
      <SubmitButton disabled={!complete || busy} pendingLabel="Submitting">
        {correction ? "Send corrected reports" : "Submit reports"}
      </SubmitButton>
    </form>
  );
}

function Slot({
  kind,
  slot,
  onFile,
  onStop,
}: {
  kind: ReportKind;
  slot: Slot;
  onFile: (file: File) => void;
  onStop: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const label = REPORT_KIND_LABEL[kind];
  const working = slot.step === "sending" || slot.step === "checking";
  return (
    <div className="rounded-control border border-line-strong p-4">
      <input
        ref={inputRef}
        type="file"
        accept={REPORT_ACCEPT[kind]}
        aria-label={`${label} file`}
        disabled={working}
        className="sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      <div className="flex flex-wrap items-center gap-3">
        {slot.step === "ready" ? (
          <FileCheck2 aria-hidden className="size-6 shrink-0 text-brand" />
        ) : (
          <FileUp aria-hidden className="size-6 shrink-0 text-ink-muted" />
        )}
        <div className="min-w-0 flex-1 basis-48" role="status">
          <p className="font-semibold">{label}</p>
          <p className="text-sm break-all text-ink-muted">
            {slot.step === "empty" || slot.step === "failed"
              ? kind === "screenshot"
                ? "PNG or JPEG, up to 10 MB"
                : "PDF, up to 25 MB"
              : slot.step === "sending"
                ? `${slot.name}: uploading, ${slot.percent}%`
                : slot.step === "checking"
                  ? `${slot.name}: checking the file`
                  : `${slot.name}, ${formatBytes(slot.size)}, uploaded`}
          </p>
        </div>
        {working ? (
          slot.step === "sending" ? (
            <Button variant="secondary" size="sm" onClick={onStop}>
              Stop
            </Button>
          ) : null
        ) : (
          <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
            {slot.step === "ready" ? "Change file" : "Choose file"}
          </Button>
        )}
      </div>
      {slot.step === "sending" ? (
        <progress
          className="mt-3 h-2 w-full accent-brand"
          max={100}
          value={slot.percent}
          aria-label={`${label} upload progress`}
        />
      ) : null}
      {slot.step === "failed" ? (
        <div className="mt-3">
          <Alert tone="danger">{slot.message}</Alert>
        </div>
      ) : null}
    </div>
  );
}
