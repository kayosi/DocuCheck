import { AccountView } from "@/features/account/components/account-view";
import { requireRole } from "@/features/auth/session";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account" };

export default async function SellerAccountPage() {
  const viewer = await requireRole("seller");
  return <AccountView viewer={viewer} />;
}
