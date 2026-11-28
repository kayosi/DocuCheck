import "server-only";

import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function listClaims() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list claims",
    await supabase
      .from("claims")
      .select("id, category, severity, status, opened_at, orders ( order_number )")
      .order("opened_at", { ascending: false })
      .limit(50),
  );
}

export async function countUnresolvedClaims() {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count unresolved claims",
    await supabase
      .from("claims")
      .select("id", { count: "exact", head: true })
      .in("status", ["open", "seller_responded"]),
  );
}
