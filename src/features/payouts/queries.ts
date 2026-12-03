import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function listSellerBalances() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list balances", await supabase.rpc("admin_seller_balances"));
}

export async function listPayouts() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list payouts", await supabase.rpc("admin_payout_history", { p_limit: 50 }));
}
