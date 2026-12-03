import { AccountView } from "@/features/account/components/account-view";
import { requireRole } from "@/features/auth/session";
import { TelegramLink } from "@/features/telegram/components/telegram-link";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account" };

export default async function SellerAccountPage() {
  const viewer = await requireRole("seller");
  const supabase = await createSupabaseServerClient();
  const { data: linked } = await supabase.rpc("seller_telegram_linked");
  return (
    <div className="space-y-6">
      <AccountView viewer={viewer} />
      <TelegramLink linked={linked === true} botName={process.env.TELEGRAM_BOT_USERNAME?.trim() || null} />
    </div>
  );
}
