import { AccountView } from "@/features/account/components/account-view";
import { requireRole } from "@/features/auth/session";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account" };

export default async function BuyerAccountPage() {
  const viewer = await requireRole("buyer");
  return <AccountView viewer={viewer} />;
}
