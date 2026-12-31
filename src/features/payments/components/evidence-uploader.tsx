"use client";

import { ImageUp, Paperclip } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/features/documents/rules";
import { sendFile } from "@/features/documents/send-file";

import { finishEvidenceUploadAction, startEvidenceUploadAction } from "../actions";
import { EVIDENCE_ACCEPT, evidenceProblem, evidenceTypeFor } from "../rules";

export type Evidence = { uploadId: string; name: string; size: number };

type Progress =
  | { step: "idle" }
  | { step: "sending"; percent: number }
  | { step: "checking" }
  | { step: "failed"; message: string };

/** Sends an optional screenshot straight to private storage. */
export function EvidenceUploader({
  orderId,
  apiKey,
  value,
  onChange,
  onBusyChange,
}: {
  orderId: string;
  /** The public (publishable) Supabase key. */
  apiKey: string;
  value: Evidence | null;
  onChange: (evidence: Evidence | null) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [progress, setProgress] = useState<Progress>({ step: "idle" });
  const inputRef = useRef<HTMLInputElement>(null);
  const abort = useRef<AbortController | null>(null);
  const inputId = useId();
  const busy = progress.step === "sending" || progress.step === "checking";

  useEffect(() => () => abort.current?.abort(), []);

  async function upload(file: File) {
    const fail = (message: string) => setProgress({ step: "failed", message });
    onChange(null);
    const problem = evidenceProblem(file.name, file.size);
    if (problem) return fail(problem);

    const controller = new AbortController();
    abort.current = controller;
    onBusyChange(true);
    setProgress({ step: "sending", percent: 0 });
    try {
      const ticket = await startEvidenceUploadAction({
        orderId,
        name: file.name,
        size: file.size,
      });
      if (!ticket.ok) return fail(ticket.message);
      await sendFile({
        url: ticket.data.uploadUrl,
        file,
        type: evidenceTypeFor(file.name)!,
        apiKey,
        headers: ticket.data.headers,
        signal: controller.signal,
        onProgress: (percent) => setProgress({ step: "sending", percent }),
      });
      setProgress({ step: "checking" });
      const result = await finishEvidenceUploadAction(ticket.data.uploadId);
      if (!result.ok) return fail(result.message);
      if (!result.data.accepted) return fail(result.data.reason);
      onChange({ uploadId: ticket.data.uploadId, name: file.name, size: file.size });
      setProgress({ step: "idle" });
    } catch {
      if (!controller.signal.aborted) {
        fail("The upload did not finish. Check your connection and try again.");
      }
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-semibold">Screenshot (optional)</legend>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={EVIDENCE_ACCEPT}
        disabled={busy}
        className="peer sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Lets the same file be chosen again after a failure.
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      {busy ? (
        <div className="rounded-control border border-line-strong p-3" role="status">
          <p className="text-sm">
            {progress.step === "sending"
              ? `Uploading, ${progress.percent}%`
              : "Checking the file"}
          </p>
          <progress
            className="mt-2 h-2 w-full accent-brand"
            max={100}
            value={progress.step === "sending" ? progress.percent : undefined}
            aria-label="Upload progress"
          />
        </div>
      ) : value ? (
        <div className="flex flex-wrap items-center gap-3 rounded-control border border-line p-3">
          <Paperclip aria-hidden className="size-5 shrink-0 text-brand" />
          <p className="min-w-0 flex-1 basis-40 text-sm break-all" role="status">
            {value.name} attached, {formatBytes(value.size)}
          </p>
          <Button variant="secondary" size="sm" onClick={() => onChange(null)}>
            Remove
          </Button>
        </div>
      ) : (
        <label
          htmlFor={inputId}
          className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-control border border-dashed border-line-strong px-4 py-3 text-sm font-semibold peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand hover:bg-subtle"
        >
          <ImageUp aria-hidden className="size-5 text-brand" />
          Add a screenshot
        </label>
      )}
      <p className="text-sm text-ink-muted">
        PNG, JPEG or PDF up to 10 MB. It helps if we need to look into the payment, but it does
        not confirm it.
      </p>
      {progress.step === "failed" ? <Alert tone="danger">{progress.message}</Alert> : null}
    </fieldset>
  );
}
