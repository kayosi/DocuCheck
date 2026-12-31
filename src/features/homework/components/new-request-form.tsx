"use client";

import { Paperclip } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SelectField, TextAreaField, TextField } from "@/components/ui/field";
import { chatFileProblem, chatTypeFor } from "@/features/chat/rules";
import { formatBytes } from "@/features/documents/rules";
import { sendFile } from "@/features/documents/send-file";

import {
  createHomeworkAction,
  finishHomeworkUploadAction,
  startHomeworkUploadAction,
} from "../actions";
import { MAX_HOMEWORK_FILE_BYTES, MAX_NOTES } from "../rules";

import type { Route } from "next";

type Attachment = { uploadId: string; name: string; size: number };

export function NewRequestForm({ apiKey }: { apiKey: string }) {
  const router = useRouter();
  const requestId = useRef<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [notes, setNotes] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("KES");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function attach(file: File) {
    setProblem(null);
    const early = chatFileProblem(file.name, file.size);
    if (early) return setProblem(early.replace("10 MB", "25 MB"));
    if (file.size > MAX_HOMEWORK_FILE_BYTES) return setProblem("The file must be 25 MB or smaller.");
    setBusy("Uploading the file");
    try {
      const ticket = await startHomeworkUploadAction({ name: file.name, size: file.size });
      if (!ticket.ok) return setProblem(ticket.message);
      await sendFile({
        url: ticket.data.uploadUrl,
        file,
        type: chatTypeFor(file.name)!,
        apiKey,
        headers: ticket.data.headers,
        signal: new AbortController().signal,
        onProgress: () => {},
      });
      setBusy("Checking the file");
      const result = await finishHomeworkUploadAction(ticket.data.uploadId);
      if (!result.ok) return setProblem(result.message);
      if (!result.data.accepted) return setProblem(result.data.reason);
      setAttachment({ uploadId: ticket.data.uploadId, name: file.name, size: file.size });
    } catch {
      setProblem("The upload did not finish. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    const due = new Date(dueAt);
    if (!dueAt || Number.isNaN(due.getTime())) return setProblem("Choose when you need the work.");
    // One id per form, so pressing the button twice sends one request.
    requestId.current ??= crypto.randomUUID();
    setBusy("Sending");
    try {
      const result = await createHomeworkAction({
        requestId: requestId.current,
        uploadId: attachment?.uploadId ?? null,
        notes,
        dueAt: due.toISOString(),
        amount,
        currency: currency as "KES" | "USDT",
      });
      if (!result.ok) return setProblem(result.message);
      router.push(`/buyer/homework/${result.data.id}` as Route);
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {problem ? <Alert tone="danger">{problem}</Alert> : null}

      <div>
        <p className="font-semibold">Your file (optional)</p>
        <p className="text-sm text-ink-muted">PDF, Word (.docx), PNG or JPEG, up to 25 MB.</p>
        <input
          ref={picker}
          type="file"
          accept=".pdf,.docx,.png,.jpg,.jpeg"
          aria-label="Choose your file"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void attach(file);
          }}
        />
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <Button variant="secondary" disabled={busy !== null} onClick={() => picker.current?.click()}>
            <Paperclip aria-hidden className="size-4" />
            {attachment ? "Choose another file" : "Choose a file"}
          </Button>
          {attachment ? (
            <span className="text-sm break-all" role="status">
              {attachment.name} ({formatBytes(attachment.size)}){" "}
              <button type="button" className="font-semibold underline" onClick={() => setAttachment(null)}>
                Remove
              </button>
            </span>
          ) : null}
          {busy && busy !== "Sending" ? (
            <span className="text-sm text-ink-muted" role="status">
              {busy}
            </span>
          ) : null}
        </div>
      </div>

      <TextAreaField
        label="Anything else we should know?"
        hint="What you need done, the subject, length, referencing style."
        rows={5}
        maxLength={MAX_NOTES}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />

      <TextField
        label="When do you need it?"
        type="datetime-local"
        required
        value={dueAt}
        onChange={(e) => setDueAt(e.target.value)}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          label="What are you willing to pay? (optional)"
          hint="Leave it empty and we will send you a quote."
          inputMode="decimal"
          autoComplete="off"
          placeholder="e.g. 1500"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <SelectField label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          <option value="KES">KES</option>
          <option value="USDT">USDT</option>
        </SelectField>
      </div>

      <p className="text-sm text-ink-muted">
        Only our team sees your request. You pay only after we agree a price. Requests with no
        activity for 30 days are deleted.
      </p>
      <Button type="submit" disabled={busy !== null}>
        {busy === "Sending" ? "Sending" : "Send request"}
      </Button>
    </form>
  );
}
