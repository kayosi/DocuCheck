import "server-only";

import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const LIMIT = 50;

async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/earnings-ops"), import("../orders-firebase/runtime")]);
  return { views, store: runtime.orderDeps().store };
}

export async function listSellerEarnings(sellerId: string) {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.sellerEarningsList(store, sellerId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list seller earnings",
    await supabase
      .from("seller_earnings")
      .select("id, amount_kes_cents, status, hold_reason, created_at, orders ( order_number )")
      .eq("seller_id", sellerId)
      .order("created_at", { ascending: false })
      .limit(LIMIT),
  );
}

export async function listSellerPayouts(sellerId: string) {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.sellerPayoutsList(store, sellerId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list seller payouts",
    await supabase
      .from("seller_payouts")
      .select("id, amount_kes_cents, method, external_reference, paid_at")
      .eq("seller_id", sellerId)
      .order("paid_at", { ascending: false })
      .limit(LIMIT),
  );
}
