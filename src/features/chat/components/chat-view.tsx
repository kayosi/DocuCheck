import { Paperclip } from "lucide-react";

import { Alert } from "@/components/ui/alert";
import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { formatBytes } from "@/features/documents/rules";
import { formatDateTime } from "@/lib/dates";
import { publicEnv } from "@/lib/env/public";
import { cn } from "@/lib/cn";

import { getChatState, listChatMessages } from "../queries";
import { CHAT_NOTICE } from "../rules";

import { ChatComposer } from "./chat-composer";

const WHO = { me: "You", buyer: "Buyer", checker: "Checker" } as const;

/** The conversation of one order, for whichever side is looking at it. */
export async function ChatView({ orderId }: { orderId: string }) {
  const state = await getChatState(orderId);
  if (!state) return null;
  const messages = await listChatMessages(orderId);
  return (
    <Card>
      <AutoRefresh seconds={10} />
      <CardHeader title="Messages" description={CHAT_NOTICE} />
      <CardBody className="space-y-4">
        {messages.length === 0 ? (
          <EmptyState title="No messages yet" description="Messages about this order appear here." />
        ) : (
          <ul className="space-y-3" aria-live="polite">
            {messages.map((message) => (
              <li
                key={message.message_id}
                className={cn("flex", message.sender === "me" ? "justify-end" : "justify-start")}
              >
                <div
                  className={cn(
                    "max-w-[85%] rounded-control border px-3 py-2",
                    message.sender === "me" ? "border-brand bg-brand-soft" : "border-line bg-surface",
                  )}
                >
                  <p className="text-xs font-semibold text-ink-muted">
                    {WHO[message.sender as keyof typeof WHO] ?? "Participant"},{" "}
                    {formatDateTime(message.created_at)}
                  </p>
                  {message.body ? <p className="break-words whitespace-pre-wrap">{message.body}</p> : null}
                  {message.attachment_id ? (
                    <p className="mt-1 text-sm">
                      <Paperclip aria-hidden className="mr-1 inline size-4" />
                      {message.attachment_ready ? (
                        // A plain link: prefetching would create download links nobody asked for.
                        <a className="font-semibold underline" href={`/api/chat-files/${message.attachment_id}`}>
                          Attached file ({formatBytes(message.attachment_size ?? 0)})
                        </a>
                      ) : (
                        <span className="text-ink-muted">Attached file, waiting for the security check</span>
                      )}
                    </p>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
        {state.can_write ? (
          <ChatComposer
            orderId={orderId}
            apiKey={publicEnv().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
          />
        ) : (
          <Alert tone="info">This conversation is read-only now that the order is closed.</Alert>
        )}
      </CardBody>
    </Card>
  );
}
