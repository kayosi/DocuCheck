import "server-only";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { unwrap, unwrapCount } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { OPEN_CLAIM_STATUSES } from "./status";

/** The buyer's own claims, optionally for one order. */
export async function listBuyerClaims(orderId?: string) {
  if (backend() === "firebase") {
    const { claims, store } = await fb();
    const viewer = await requireRole("buyer");
    return (await claims.buyerClaims(store, viewer.id, orderId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list buyer claims",
    await supabase.rpc("buyer_claims", { p_order_id: orderId }),
  );
}

/** A checker's claims. Never the buyer's identity, never payment matters. */
export async function listSellerClaims(orderId?: string) {
  if (backend() === "firebase") {
    const { claims, store } = await fb();
    const viewer = await requireRole("seller");
    return (await claims.sellerClaims(store, viewer.id, orderId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list seller claims",
    await supabase.rpc("seller_claims", { p_order_id: orderId }),
  );
}

const ADMIN_COLUMNS = `id, category, severity, status, source, description, seller_response,
  seller_action, seller_response_due_at, seller_responded_at, resolution_note, resolved_at,
  opened_at, order_id, buyer_id, seller_id, reference_key,
  orders ( order_number, status )`;

export async function listClaims(scope: "needs_decision" | "waiting" | "closed") {
  if (backend() === "firebase") {
    const { claims, store } = await fb();
    await requireRole("admin");
    return (await claims.adminListClaims(store, scope)) as never;
  }
  const supabase = await createSupabaseServerClient();
  const query = supabase.from("claims").select(ADMIN_COLUMNS);
  const filtered =
    scope === "closed"
      ? query.not("status", "in", `(${OPEN_CLAIM_STATUSES.join(",")})`)
      : scope === "waiting"
        ? query.in("status", ["open", "corrected"])
        : query.in("status", ["escalated", "seller_responded"]);
  return unwrap(
    "list claims",
    await filtered.order("opened_at", { ascending: scope === "needs_decision" }).limit(100),
  );
}

export async function getClaim(claimId: string) {
  if (backend() === "firebase") {
    const { claims, store } = await fb();
    await requireRole("admin");
    return (await claims.adminGetClaim(store, claimId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load claim",
    await supabase
      .from("claims")
      .select(ADMIN_COLUMNS)
      .eq("id", claimId)
      .maybeSingle(),
  );
}

export async function listClaimEvents(claimId: string) {
  if (backend() === "firebase") {
    const { claims, store } = await fb();
    await requireRole("admin");
    return (await claims.adminClaimEvents(store, claimId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list claim events",
    await supabase
      .from("claim_events")
      .select("id, actor_role, event, note, created_at")
      .eq("claim_id", claimId)
      .order("id"),
  );
}

export async function countClaimsNeedingDecision() {
  if (backend() === "firebase") {
    const { claims, store } = await fb();
    await requireRole("admin");
    return (await claims.countClaims(store, "needs_decision")) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count claims needing a decision",
    await supabase
      .from("claims")
      .select("id", { count: "exact", head: true })
      .in("status", ["escalated", "seller_responded"]),
  );
}

export async function countUnresolvedClaims() {
  if (backend() === "firebase") {
    const { claims, store } = await fb();
    await requireRole("admin");
    return (await claims.countClaims(store, "unresolved")) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count unresolved claims",
    await supabase
      .from("claims")
      .select("id", { count: "exact", head: true })
      .in("status", [...OPEN_CLAIM_STATUSES]),
  );
}

async function fb() {
  const [claims, runtime] = await Promise.all([import("../orders-firebase/claims"), import("../orders-firebase/runtime")]);
  return { claims, store: runtime.orderDeps().store };
}
