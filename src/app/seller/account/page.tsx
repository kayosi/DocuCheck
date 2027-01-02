import { AccountView } from "@/features/account/components/account-view";
import { requireRole } from "@/features/auth/session";
import { TelegramLink } from "@/features/telegram/components/telegram-link";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account" };

export default async function SellerAccountPage() {
  const viewer = await requireRole("seller");
  let linked: boolean | null = null;
  const [{ sellerTelegramLinked }, { orderDeps }] = await Promise.all([import("@/features/orders-firebase/telegram"), import("@/features/orders-firebase/runtime")]);
  linked = await sellerTelegramLinked(orderDeps().store, viewer.id);
  return (
    <div className="space-y-6">
      <AccountView viewer={viewer} />
      <TelegramLink linked={linked === true} botName={process.env.TELEGRAM_BOT_USERNAME?.trim() || null} />
    </div>
  );
}
