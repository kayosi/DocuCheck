"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";

import { sendSupportMessageAction } from "../actions";
import { MAX_SUPPORT_MESSAGE, type SupportMessage } from "../rules";

const POLL_MS = 5000;
const time = new Intl.DateTimeFormat("en-KE", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Africa/Nairobi",
});

/** Live chat with the site team. Checks for replies every few seconds while open. */
export function SupportChat({ defaultName }: { defaultName: string }) {
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [closed, setClosed] = useState(false);
  const [name, setName] = useState(defaultName);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/support/thread", { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { messages: SupportMessage[]; closed: boolean };
      setMessages(data.messages);
      setClosed(data.closed);
    } catch {
      // A missed check is fine; the next one tries again.
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void load(), 0);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, POLL_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);

  const count = messages.length;
  useEffect(() => {
    if (count > 0) end.current?.scrollIntoView({ block: "end" });
  }, [count]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      const result = await sendSupportMessageAction({ name, body });
      if (!result.ok) return setProblem(result.message);
      setBody("");
      await load();
    } finally {
      setBusy(false);
    }
  }

  const started = messages.length > 0;

  return (
    <div className="flex flex-col rounded-surface border border-line bg-surface">
      <div
        className="max-h-96 min-h-48 space-y-3 overflow-y-auto p-4"
        role="log"
        aria-live="polite"
        aria-label="Chat messages"
      >
        {!loaded ? (
          <p className="text-sm text-ink-muted">Loading</p>
        ) : !started ? (
          <p className="text-ink-muted">
            Ask us anything about orders, payments or becoming a checker. Replies appear here.
          </p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={cn("flex", m.fromAdmin ? "justify-start" : "justify-end")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-control border px-3 py-2",
                  m.fromAdmin ? "border-line bg-canvas" : "border-brand bg-brand-soft",
                )}
              >
                <p className="text-xs font-semibold text-ink-muted">
                  {m.fromAdmin ? "Support" : "You"}, {time.format(new Date(m.createdAt))}
                </p>
                <p className="break-words whitespace-pre-wrap">{m.body}</p>
              </div>
            </div>
          ))
        )}
        <div ref={end} />
      </div>

      <form onSubmit={send} className="space-y-3 border-t border-line p-4">
        {problem ? <Alert tone="danger">{problem}</Alert> : null}
        {closed ? (
          <p className="text-sm text-ink-muted">
            This chat was closed. Send a message to open it again.
          </p>
        ) : null}
        {!started ? (
          <div>
            <label htmlFor="support-name" className="block text-sm font-semibold">
              Your name
            </label>
            <input
              id="support-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              required
              autoComplete="name"
              className="mt-1 min-h-11 w-full rounded-control border border-line-strong bg-surface px-3"
            />
          </div>
        ) : null}
        <div>
          <label htmlFor="support-body" className="block text-sm font-semibold">
            Message
          </label>
          <textarea
            id="support-body"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={MAX_SUPPORT_MESSAGE}
            rows={3}
            required
            className="mt-1 w-full rounded-control border border-line-strong bg-surface px-3 py-2"
          />
        </div>
        <Button type="submit" disabled={busy || body.trim() === "" || name.trim() === ""}>
          {busy ? "Sending" : "Send message"}
        </Button>
        <p className="text-xs text-ink-muted">
          Do not share passwords or one-time codes in chat. Chats are kept for 90 days.
        </p>
      </form>
    </div>
  );
}
