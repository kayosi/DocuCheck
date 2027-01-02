import "server-only";


export const NOTIFICATION_LIMIT = 50;

// Filtered by owner as well as by row level security: an administrator may read
// every notification, but these are for one person.

async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/notifications"), import("../orders-firebase/runtime")]);
  return { views, store: runtime.orderDeps().store };
}

export async function listNotifications(userId: string): Promise<{ id: string; kind: string; title: string; body: string; created_at: string; read_at: string | null; }[]> {
  const { views, store } = await fbStore();
  return (await views.listNotifications(store, userId)) as never;
}

export async function countUnreadNotifications(userId: string): Promise<number> {
  const { views, store } = await fbStore();
  return views.countUnreadNotifications(store, userId);
}

export async function countFailedNotifications(): Promise<number> {
  const { views, store } = await fbStore();
  return views.countFailedNotifications(store);
}
