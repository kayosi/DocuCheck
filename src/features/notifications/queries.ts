import "server-only";

import { backend } from "@/lib/backend";
import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const NOTIFICATION_LIMIT = 50;

// Filtered by owner as well as by row level security: an administrator may read
// every notification, but these are for one person.

async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/notifications"), import("../orders-firebase/runtime")]);
  return { views, store: runtime.orderDeps().store };
}

export async function listNotifications(userId: string) {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.listNotifications(store, userId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list notifications",
    await supabase
      .from("notifications")
      .select("id, kind, title, body, created_at, read_at")
      .eq("user_id", userId)
      .eq("channel", "in_app")
      .order("created_at", { ascending: false })
      .limit(NOTIFICATION_LIMIT),
  );
}

export async function countUnreadNotifications(userId: string) {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return views.countUnreadNotifications(store, userId);
  }
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count unread notifications",
    await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("channel", "in_app")
      .is("read_at", null),
  );
}

export async function countFailedNotifications() {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return views.countFailedNotifications(store);
  }
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count failed notifications",
    await supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed"),
  );
}
