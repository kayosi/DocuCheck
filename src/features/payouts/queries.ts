import "server-only";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/earnings-ops"), import("../orders-firebase/runtime")]);
  await requireRole("admin");
  return { views, store: runtime.orderDeps().store };
}

export async function listSellerBalances() {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.adminSellerBalances(store)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list balances", await supabase.rpc("admin_seller_balances"));
}

export async function listPayouts() {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.adminPayoutHistory(store, 50)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list payouts", await supabase.rpc("admin_payout_history", { p_limit: 50 }));
}
