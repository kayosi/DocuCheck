import "server-only";

import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Website credit in KES cents. Zero when the buyer has no ledger entries. */
export async function getBuyerCreditBalance(buyerId: string): Promise<number> {
  const supabase = await createSupabaseServerClient();
  const row = unwrap(
    "load credit balance",
    await supabase
      .from("buyer_credit_balances")
      .select("balance_kes_cents")
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  );
  return row?.balance_kes_cents ?? 0;
}

export async function getPayLaterStatus(buyerId: string) {
  const supabase = await createSupabaseServerClient();
  const row = unwrap(
    "load pay later status",
    await supabase
      .from("pay_later_accounts")
      .select("status")
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  );
  return row?.status ?? null;
}

export async function countPendingPayments() {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count pending payments",
    await supabase
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
  );
}
