import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const LIMIT = 50;

export async function listSellerEarnings(sellerId: string) {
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
