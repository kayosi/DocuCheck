import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/cn";

import { formatAmount } from "../rules";

export type ThreadMessage = {
  id: string;
  from_admin: boolean;
  kind: string;
  body: string | null;
  amount_cents: number | null;
  payment_method: string | null;
  payment_reference: string | null;
  created_at: string;
};

/** The conversation, seen from one side. `viewer` says whose messages sit on the right. */
export function HomeworkThread({
  messages,
  currency,
  viewer,
}: {
  messages: ThreadMessage[];
  currency: string;
  viewer: "buyer" | "admin";
}) {
  if (messages.length === 0) {
    return <p className="text-ink-muted">No messages yet. Write the first one below.</p>;
  }
  return (
    <ul className="space-y-3" aria-live="polite" aria-label="Conversation">
      {messages.map((m) => {
        const mine = (viewer === "admin") === m.from_admin;
        const who = m.from_admin ? (viewer === "admin" ? "You" : "Support") : viewer === "admin" ? "Client" : "You";
        if (m.kind === "system") {
          return (
            <li key={m.id} className="rounded-control bg-brand-soft px-3 py-2 text-center text-sm">
              {m.body}
            </li>
          );
        }
        return (
          <li key={m.id} className={cn("flex", mine ? "justify-end" : "justify-start")}>
            <div
              className={cn(
                "max-w-[85%] rounded-control border px-3 py-2",
                m.kind === "offer" ? "border-gold bg-surface" : mine ? "border-brand bg-brand-soft" : "border-line bg-surface",
              )}
            >
              <p className="text-xs font-semibold text-ink-muted">
                {who}, {formatDateTime(m.created_at)}
              </p>
              {m.kind === "offer" ? (
                <p className="font-semibold">Price offer: {formatAmount(m.amount_cents ?? 0, currency)}</p>
              ) : m.kind === "payment" ? (
                <>
                  <p className="font-semibold">Payment reported</p>
                  <p className="text-sm break-all">
                    {m.payment_method}, ID {m.payment_reference}
                  </p>
                  {m.body ? <p className="break-words whitespace-pre-wrap">{m.body}</p> : null}
                </>
              ) : (
                <p className="break-words whitespace-pre-wrap">{m.body}</p>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
