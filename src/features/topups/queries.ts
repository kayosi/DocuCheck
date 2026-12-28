import "server-only";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

// Both reads go through database functions that check who is asking.

async function firebaseParts() {
  const [topups, { orderDeps }] = await Promise.all([
    import("../orders-firebase/topups"),
    import("../orders-firebase/runtime"),
  ]);
  return { topups, deps: orderDeps() };
}

export async function listMyTopups() {
  if (backend() === "firebase") {
    const [{ topups, deps }, buyer] = await Promise.all([firebaseParts(), requireRole("buyer")]);
    return (await topups.buyerTopups(deps, buyer.id)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list top-ups", await supabase.rpc("buyer_topups"));
}

export type TopupFilter = "pending" | "credited" | "rejected" | "all";

export async function listTopups(status: TopupFilter) {
  if (backend() === "firebase") {
    const [{ topups, deps }] = await Promise.all([firebaseParts(), requireRole("admin")]);
    return (await topups.adminTopups(deps, status)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("list top-up queue", await supabase.rpc("admin_topups", { p_status: status }));
}
