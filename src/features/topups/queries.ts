import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Both reads go through database functions that check who is asking.

export async function listMyTopups() {
  const supabase = await createSupabaseServerClient();
  return unwrap("list top-ups", await supabase.rpc("buyer_topups"));
}

export type TopupFilter = "pending" | "credited" | "rejected" | "all";

export async function listTopups(status: TopupFilter) {
  const supabase = await createSupabaseServerClient();
  return unwrap("list top-up queue", await supabase.rpc("admin_topups", { p_status: status }));
}
