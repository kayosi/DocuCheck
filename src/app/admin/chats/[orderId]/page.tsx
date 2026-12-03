import Link from "next/link";
import { notFound } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { requireRole } from "@/features/auth/session";
import { listAdminChat } from "@/features/chat/queries";
import { formatBytes } from "@/features/documents/rules";
import { SCAN_STATUS } from "@/features/documents/status";
import { StatusBadge } from "@/components/ui/status-badge";
import { formatDateTime } from "@/lib/dates";
import { uuidSchema } from "@/lib/validation";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Chat" };

export default async function AdminChatPage({ params }: PageProps<"/admin/chats/[orderId]">) {
  await requireRole("admin");
  const { orderId } = await params;
  if (!uuidSchema.safeParse(orderId).success) notFound();
  // Reading is recorded in the audit log, once an hour per order.
  const messages = await listAdminChat(orderId);
  return (
    <div className="space-y-6">
      <Link href="/admin/claims" className="inline-block py-1 text-sm font-semibold underline">
        Claims
      </Link>
      <PageHeader title="Order conversation" description="Everything both sides sent, including blocked messages." />
      <Alert tone="info">Opening this conversation is recorded in the audit log.</Alert>
      <Card>
        <CardHeader title="Messages" />
        <CardBody>
          {messages.length === 0 ? (
            <EmptyState title="No messages" description="Nobody has written in this order." />
          ) : (
            <ul className="space-y-3">
              {messages.map((message) => (
                <li key={message.message_id} className="rounded-control border border-line px-3 py-2">
                  <p className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink-muted">
                    {message.sender_role === "buyer" ? "Buyer" : "Checker"},{" "}
                    {formatDateTime(message.created_at)}
                    {message.blocked_reason ? <StatusBadge status={{ label: `Blocked: ${message.blocked_reason}`, tone: "danger" }} /> : null}
                    {message.flag_reason ? <StatusBadge status={{ label: `Flagged: ${message.flag_reason}`, tone: "warning" }} /> : null}
                  </p>
                  {message.body ? <p className="break-words whitespace-pre-wrap">{message.body}</p> : null}
                  {message.attachment_id ? (
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-sm">
                      <a className="font-semibold underline" href={`/admin/files/chat/${message.attachment_id}`}>
                        {message.attachment_name} ({formatBytes(message.attachment_size ?? 0)})
                      </a>
                      {message.attachment_scan ? <StatusBadge status={SCAN_STATUS[message.attachment_scan]} /> : null}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </CardBody>
      </Card>
    </div>
  );
}
