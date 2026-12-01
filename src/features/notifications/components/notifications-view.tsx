import { AutoRefresh } from "@/components/ui/auto-refresh";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { formatDateTime } from "@/lib/dates";

import { listNotifications, NOTIFICATION_LIMIT } from "../queries";
import { MarkRead } from "./mark-read";

/** One person's messages. The page that renders this checks their role. */
export async function NotificationsView({ userId }: { userId: string }) {
  const notifications = await listNotifications(userId);
  const newest = notifications[0];
  const unread = notifications.some((item) => !item.read_at);

  return (
    <div>
      <AutoRefresh seconds={60} />
      <PageHeader
        title="Notifications"
        description={`Your ${NOTIFICATION_LIMIT} most recent. Times are East Africa Time.`}
        action={unread && newest ? <MarkRead upTo={newest.created_at} /> : null}
      />
      <Card className="overflow-hidden">
        {notifications.length === 0 ? (
          <EmptyState
            title="No notifications"
            description="Updates about your account and orders appear here."
          />
        ) : (
          <ul className="divide-y divide-line">
            {notifications.map((item) => (
              <li key={item.id} className="px-4 py-4 sm:px-6">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <p className="font-semibold">
                    {item.title}
                    {item.read_at ? null : (
                      <span className="ml-2 align-middle">
                        <Badge tone="info">New</Badge>
                      </span>
                    )}
                  </p>
                  <time dateTime={item.created_at} className="text-sm text-ink-muted">
                    {formatDateTime(item.created_at)}
                  </time>
                </div>
                <p className="mt-1 max-w-2xl break-words">{item.body}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
