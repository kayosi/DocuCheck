"use client";

import { FileCheck2, FileUp } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { finishUploadAction, startUploadAction } from "../actions";
import { DOCUMENT_ACCEPT, documentTypeFor, fileProblem, formatBytes } from "../rules";
import { sendFile } from "../send-file";

export type UploadedDocument = { uploadId: string; name: string; size: number; scanned: boolean };

type Progress =
  | { step: "idle" }
  | { step: "sending"; name: string; percent: number }
  | { step: "checking"; name: string }
  | { step: "failed"; message: string };

/**
 * Sends the chosen file straight to private storage, then asks the server to
 * inspect it. The file never passes through a form submission.
 */
export function DocumentUploader({
  apiKey,
  value,
  onChange,
  onBusyChange,
}: {
  /** The public (publishable) Supabase key. */
  apiKey: string;
  value: UploadedDocument | null;
  onChange: (document: UploadedDocument | null) => void;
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
    const problem = fileProblem(file.name, file.size);
    if (problem) return fail(problem);

    const controller = new AbortController();
    abort.current = controller;
    onBusyChange(true);
    setProgress({ step: "sending", name: file.name, percent: 0 });
    try {
      const ticket = await startUploadAction({ name: file.name, size: file.size });
      if (!ticket.ok) return fail(ticket.message);
      await sendFile({
        url: ticket.data.uploadUrl,
        file,
        type: documentTypeFor(file.name)!,
        apiKey,
        headers: ticket.data.headers,
        signal: controller.signal,
        onProgress: (percent) => setProgress({ step: "sending", name: file.name, percent }),
      });
      setProgress({ step: "checking", name: file.name });
      const result = await finishUploadAction(ticket.data.uploadId);
      if (!result.ok) return fail(result.message);
      if (!result.data.accepted) return fail(result.data.reason);
      onChange({
        uploadId: ticket.data.uploadId,
        name: file.name,
        size: file.size,
        scanned: result.data.scanStatus === "clean",
      });
      setProgress({ step: "idle" });
    } catch {
      if (!controller.signal.aborted) {
        fail("The upload did not finish. Check your connection and try again.");
      } else {
        setProgress({ step: "idle" });
      }
    } finally {
      onBusyChange(false);
    }
  }

  return (
    <div className="space-y-3">
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={DOCUMENT_ACCEPT}
        disabled={busy}
        className="peer sr-only"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // Lets the same file be chosen again after a failure.
          event.target.value = "";
          if (file) void upload(file);
        }}
      />
      {progress.step === "sending" || progress.step === "checking" ? (
        <div className="rounded-control border border-line-strong p-4" role="status">
          <p className="font-semibold break-all">{progress.name}</p>
          <p className="mt-1 text-sm text-ink-muted">
            {progress.step === "sending"
              ? `Uploading, ${progress.percent}%`
              : "Checking the file"}
          </p>
          <progress
            className="mt-3 h-2 w-full accent-brand"
            max={100}
            value={progress.step === "sending" ? progress.percent : undefined}
            aria-label="Upload progress"
          />
          {progress.step === "sending" ? (
            <Button
              variant="secondary"
              size="sm"
              className="mt-3"
              onClick={() => abort.current?.abort()}
            >
              Stop upload
            </Button>
          ) : null}
        </div>
      ) : value ? (
        <div className="flex flex-wrap items-center gap-3 rounded-control border border-brand bg-brand-soft p-4">
          <FileCheck2 aria-hidden className="size-6 shrink-0 text-brand" />
          <div className="min-w-0 flex-1 basis-52" role="status">
            <p className="font-semibold break-all">{value.name}</p>
            <p className="text-sm text-ink-muted">
              {formatBytes(value.size)}, uploaded.{" "}
              {value.scanned ? "Security scan passed." : "Security scan still to come."}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
            Change file
          </Button>
        </div>
      ) : (
        <label
          htmlFor={inputId}
          className="flex cursor-pointer flex-col items-center rounded-control border-2 border-dashed border-line-strong px-4 py-8 text-center peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-brand hover:bg-subtle"
        >
          <FileUp aria-hidden className="size-8 text-brand" />
          <span className="mt-3 font-semibold">Choose your document</span>
          <span className="mt-1 text-sm text-ink-muted">PDF or Word (.docx), up to 25 MB</span>
        </label>
      )}
      {progress.step === "failed" ? <Alert tone="danger">{progress.message}</Alert> : null}
    </div>
  );
}
