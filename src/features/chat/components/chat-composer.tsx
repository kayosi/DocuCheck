"use client";

import { Paperclip } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { formatBytes } from "@/features/documents/rules";
import { sendFile } from "@/features/documents/send-file";

import { finishChatUploadAction, sendChatMessageAction, startChatUploadAction } from "../actions";
import { CHAT_ACCEPT, chatFileProblem, chatTypeFor, MAX_CHAT_MESSAGE } from "../rules";

type Attachment = { uploadId: string; name: string; size: number };

export function ChatComposer({ orderId, apiKey }: { orderId: string; apiKey: string }) {
  const router = useRouter();
  const [body, setBody] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function attach(file: File) {
    setProblem(null);
    const early = chatFileProblem(file.name, file.size);
    if (early) return setProblem(early);
    setBusy("Uploading the file");
    try {
      const ticket = await startChatUploadAction({ orderId, name: file.name, size: file.size });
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
      const result = await finishChatUploadAction(ticket.data.uploadId);
      if (!result.ok) return setProblem(result.message);
      if (!result.data.accepted) return setProblem(result.data.reason);
      setAttachment({ uploadId: ticket.data.uploadId, name: file.name, size: file.size });
    } catch {
      setProblem("The upload did not finish. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    setProblem(null);
    setBusy("Sending");
    try {
      const result = await sendChatMessageAction({
        orderId,
        body,
        uploadId: attachment?.uploadId ?? null,
      });
      if (!result.ok) return setProblem(result.message);
      if (!result.data.sent) return setProblem(result.data.reason);
      setBody("");
      setAttachment(null);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  const empty = body.trim() === "" && !attachment;
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!empty && !busy) void send();
      }}
    >
      {problem ? <Alert tone="danger">{problem}</Alert> : null}
      <label className="sr-only" htmlFor="chat-body">
        Message
      </label>
      <textarea
        id="chat-body"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        maxLength={MAX_CHAT_MESSAGE}
        rows={3}
        placeholder="Write a message"
        className="block w-full rounded-control border border-line-strong bg-surface px-3 py-2 text-base text-ink"
      />
      {attachment ? (
        <p className="text-sm break-all" role="status">
          Attached: {attachment.name} ({formatBytes(attachment.size)}){" "}
          <button type="button" className="font-semibold underline" onClick={() => setAttachment(null)}>
            Remove
          </button>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3">
        <input
          ref={input}
          type="file"
          accept={CHAT_ACCEPT}
          aria-label="Attach a file"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) void attach(file);
          }}
        />
        <Button type="submit" disabled={empty || busy !== null}>
          {busy === "Sending" ? "Sending" : "Send"}
        </Button>
        <Button
          variant="secondary"
          disabled={busy !== null}
          onClick={() => input.current?.click()}
        >
          <Paperclip aria-hidden className="size-4" />
          Attach file
        </Button>
        {busy && busy !== "Sending" ? (
          <span className="text-sm text-ink-muted" role="status">
            {busy}
          </span>
        ) : null}
      </div>
    </form>
  );
}
