import { requireRole } from "@/features/auth/session";
import { NotificationsView } from "@/features/notifications/components/notifications-view";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const viewer = await requireRole("seller");
  return <NotificationsView userId={viewer.id} />;
}
