// What the notification bell shows, on the Store. Every notification is shown on the
// website; email and Telegram are sent separately by the outbox. Administrators also
// see the notices addressed to all administrators.

import type { Store } from "@/lib/store/types";

import { ms } from "./engine";

export const NOTIFICATION_LIMIT = 50;

async function isAdmin(store: Store, userId: string): Promise<boolean> {
  return (await store.get(`users/${userId}`))?.role === "admin";
}

export async function listNotifications(store: Store, userId: string) {
  const [own, shared] = await Promise.all([
    store.query({ collection: "notifications", where: [["userId", userId]], orderBy: ["at", "desc"], limit: NOTIFICATION_LIMIT }),
    (await isAdmin(store, userId)) ? store.query({ collection: "notifications", where: [["audience", "admin"]], orderBy: ["at", "desc"], limit: NOTIFICATION_LIMIT }) : Promise.resolve([]),
  ]);
  return [...own, ...shared]
    .sort((a, b) => String(b.data.at).localeCompare(String(a.data.at)))
    .slice(0, NOTIFICATION_LIMIT)
    .map((n) => ({ id: n.path.split("/")[1]!, kind: n.data.kind as string, title: n.data.title as string, body: n.data.body as string, created_at: n.data.at as string, read_at: (n.data.readAt as string | null) ?? null }));
}

export async function countUnreadNotifications(store: Store, userId: string): Promise<number> {
  return (await listNotifications(store, userId)).filter((n) => !n.read_at).length;
}

export async function countFailedNotifications(store: Store): Promise<number> {
  return (await store.query({ collection: "notifications", where: [["dispatch", "failed"]], limit: 500 })).length;
}

/** Marks what the page showed as read. Anything newer stays unread. */
export async function markNotificationsRead(store: Store, userId: string, upTo: string, now: Date): Promise<void> {
  const shown = (await listNotifications(store, userId)).filter((n) => !n.read_at && ms(n.created_at) <= ms(upTo));
  const at = now.toISOString();
  for (let i = 0; i < shown.length; i += 25) {
    await store.transaction(async (tx) => {
      const batch = shown.slice(i, i + 25);
      const docs = await Promise.all(batch.map((n) => tx.get(`notifications/${n.id}`)));
      batch.forEach((n, index) => {
        if (docs[index] && !docs[index]!.readAt) tx.update(`notifications/${n.id}`, { readAt: at });
      });
    });
  }
}
