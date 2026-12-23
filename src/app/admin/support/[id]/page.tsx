import { notFound } from "next/navigation";

import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { requireRole } from "@/features/auth/session";
import { ReplyForm } from "@/features/support/components/reply-form";
import { adminThread } from "@/features/support/queries";
import { formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/cn";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Live chat" };

export default async function AdminSupportThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireRole("admin");
  const { id } = await params;
  if (!uuidSchema.safeParse(id).success) notFound();
  const messages = await adminThread(id);
  if (messages.length === 0) notFound();
  const { display_name: name, status } = messages[0]!;
  return (
    <Card>
      <AutoRefresh seconds={10} />
      <CardHeader title={name} description={status === "closed" ? "Closed" : "Open"} />
      <CardBody className="space-y-4">
        <ul className="space-y-3" aria-live="polite">
          {messages.map((m) => (
            <li key={m.id} className={cn("flex", m.from_admin ? "justify-end" : "justify-start")}>
              <div
                className={cn(
                  "max-w-[85%] rounded-control border px-3 py-2",
                  m.from_admin ? "border-brand bg-brand-soft" : "border-line bg-surface",
                )}
              >
                <p className="text-xs font-semibold text-ink-muted">
                  {m.from_admin ? "You" : name}, {formatDateTime(m.created_at)}
                </p>
                <p className="break-words whitespace-pre-wrap">{m.body}</p>
              </div>
            </li>
          ))}
        </ul>
        <ReplyForm conversationId={id} closed={status === "closed"} />
      </CardBody>
    </Card>
  );
}
