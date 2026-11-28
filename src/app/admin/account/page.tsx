import { AccountView } from "@/features/account/components/account-view";
import { requireRole } from "@/features/auth/session";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account" };

export default async function AdminAccountPage() {
  const viewer = await requireRole("admin");
  return <AccountView viewer={viewer} />;
}
