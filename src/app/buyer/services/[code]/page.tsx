import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import {
  DeleteChatForm,
  MessageComposer,
  NewChatForm,
} from "@/features/ai/components/buyer-forms";
import { listConversations, listMessages, listServices } from "@/features/ai/queries";
import { ACCURACY_NOTICE, CHAT_RETENTION_NOTICE } from "@/features/ai/rules";
import { requireRole } from "@/features/auth/session";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/dates";

import type { Metadata } from "next";
import type { Route } from "next";

export const metadata: Metadata = { title: "AI chat" };

const PLACEHOLDERS: Record<string, string> = {
  assistant: "Ask a question or describe what you need help with.",
  editor: "Paste the text you want checked for spelling, grammar and clarity.",
  design: "Describe what you are making, who it is for and any colours or wording you have.",
};

export default async function ServiceChatPage({
  params,
  searchParams,
}: PageProps<"/buyer/services/[code]">) {
  await requireRole("buyer");
  const { code } = await params;
  const { chat } = await searchParams;

  const services = await listServices();
  const service = services.find((s) => s.code === code);
  if (!service) notFound();

  const back = (
    <Link href="/buyer/services" className="inline-block py-1 text-sm font-semibold underline">
      AI services
    </Link>
  );
  if (service.ends_at === null) {
    return (
      <div className="space-y-6">
        {back}
        <PageHeader title={service.name} description={service.description} />
        <Alert tone="warning" title="This service is not in your plans">
          Choose a plan that includes it on the AI services page.
        </Alert>
      </div>
    );
  }

  const conversations = await listConversations(code);
  const requested = typeof chat === "string" ? chat : undefined;
  const current = conversations.find((c) => c.id === requested) ?? conversations[0];
  const messages = current ? await listMessages(current.id) : [];

  return (
    <div className="space-y-6">
      {back}
      <PageHeader
        title={service.name}
        description={`${service.remaining} messages left. Access ends ${formatDateTime(service.ends_at)}.`}
      />
      <Alert tone="info">
        <p>{CHAT_RETENTION_NOTICE}</p>
        <p className="mt-1">{ACCURACY_NOTICE}</p>
      </Alert>

      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <Card className="self-start overflow-hidden">
          <CardHeader title="Chats" />
          <CardBody className="space-y-4">
            <NewChatForm service={code} />
            {conversations.length === 0 ? (
              <p className="text-sm text-ink-muted">No chats in the last 24 hours.</p>
            ) : (
              <ul className="space-y-1">
                {conversations.map((conversation) => (
                  <li key={conversation.id}>
                    <Link
                      href={`/buyer/services/${code}?chat=${conversation.id}` as Route}
                      aria-current={conversation.id === current?.id ? "page" : undefined}
                      className={cn(
                        "block rounded-control px-3 py-2 text-sm hover:bg-subtle",
                        conversation.id === current?.id && "bg-subtle font-semibold",
                      )}
                    >
                      <span className="block truncate">{conversation.title ?? "New chat"}</span>
                      <span className="block text-ink-muted">
                        Deleted {formatDateTime(conversation.expires_at)}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>

        <Card className="overflow-hidden">
          {current ? (
            <>
              <CardHeader
                title={current.title ?? "New chat"}
                description={`This chat is deleted ${formatDateTime(current.expires_at)} unless you keep writing.`}
                action={<DeleteChatForm conversationId={current.id} service={code} />}
              />
              <CardBody className="space-y-4">
                {messages.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    Nothing here yet. Write your first message below.
                  </p>
                ) : (
                  <ol className="space-y-3" aria-label="Messages">
                    {messages.map((message) => (
                      <li
                        key={message.id}
                        className={cn(
                          "rounded-control px-4 py-3",
                          message.role === "user"
                            ? "ml-auto max-w-[90%] bg-subtle"
                            : "mr-auto max-w-[90%] border border-line",
                        )}
                      >
                        <p className="mb-1 text-sm font-semibold">
                          {message.role === "user" ? "You" : service.name}
                        </p>
                        {/* Plain text only: a reply can never add markup to the page. */}
                        <p className="break-words whitespace-pre-wrap">{message.content}</p>
                      </li>
                    ))}
                  </ol>
                )}
                {service.remaining > 0 ? (
                  <MessageComposer
                    conversationId={current.id}
                    placeholder={PLACEHOLDERS[service.code] ?? "Write your message."}
                  />
                ) : (
                  <Alert tone="warning" title="No messages left">
                    You have used every message in your plans for this service.
                  </Alert>
                )}
              </CardBody>
            </>
          ) : (
            <EmptyState
              title="Start a chat"
              description="Press New chat, then write your first message."
            />
          )}
        </Card>
      </div>
    </div>
  );
}
