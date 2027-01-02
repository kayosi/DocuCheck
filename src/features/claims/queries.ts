import "server-only";

import { requireRole } from "@/features/auth/session";


/** The buyer's own claims, optionally for one order. */
export async function listBuyerClaims(orderId?: string): Promise<{ category: import("@/lib/db-types").Database["public"]["Enums"]["claim_category"]; claim_id: string; description: string; opened_at: string; order_id: string; order_number: number; resolution_note: string; resolved_at: string; review_ends_at: string; seller_action: string; seller_response_due_at: string; status: import("@/lib/db-types").Database["public"]["Enums"]["claim_status"]; }[]> {
  const { claims, store } = await fb();
  const viewer = await requireRole("buyer");
  return (await claims.buyerClaims(store, viewer.id, orderId)) as never;
}

/** A checker's claims. Never the buyer's identity, never payment matters. */
export async function listSellerClaims(orderId?: string): Promise<{ category: import("@/lib/db-types").Database["public"]["Enums"]["claim_category"]; claim_id: string; description: string; opened_at: string; order_id: string; order_number: number; resolution_note: string; resolved_at: string; seller_action: string; seller_response: string; seller_response_due_at: string; status: import("@/lib/db-types").Database["public"]["Enums"]["claim_status"]; }[]> {
  const { claims, store } = await fb();
  const viewer = await requireRole("seller");
  return (await claims.sellerClaims(store, viewer.id, orderId)) as never;
}

export async function listClaims(scope: "needs_decision" | "waiting" | "closed"): Promise<{ id: string; category: "missing_report" | "incorrect_report" | "quality" | "suspected_fake_report" | "privacy_leak" | "other" | "payment_problem" | "cash_refund_demand" | "system_fault"; severity: "standard" | "serious"; status: "rejected" | "open" | "seller_responded" | "upheld" | "withdrawn" | "corrected" | "escalated" | "resolved"; source: string; description: string; seller_response: string | null; seller_action: string | null; seller_response_due_at: string | null; seller_responded_at: string | null; resolution_note: string | null; resolved_at: string | null; opened_at: string; order_id: string | null; buyer_id: string | null; seller_id: string | null; reference_key: string | null; orders: { order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; } | null; }[]> {
  const { claims, store } = await fb();
  await requireRole("admin");
  return (await claims.adminListClaims(store, scope)) as never;
}

export async function getClaim(claimId: string): Promise<{ id: string; category: "missing_report" | "incorrect_report" | "quality" | "suspected_fake_report" | "privacy_leak" | "other" | "payment_problem" | "cash_refund_demand" | "system_fault"; severity: "standard" | "serious"; status: "rejected" | "open" | "seller_responded" | "upheld" | "withdrawn" | "corrected" | "escalated" | "resolved"; source: string; description: string; seller_response: string | null; seller_action: string | null; seller_response_due_at: string | null; seller_responded_at: string | null; resolution_note: string | null; resolved_at: string | null; opened_at: string; order_id: string | null; buyer_id: string | null; seller_id: string | null; reference_key: string | null; orders: { order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; } | null; } | null> {
  const { claims, store } = await fb();
  await requireRole("admin");
  return (await claims.adminGetClaim(store, claimId)) as never;
}

export async function listClaimEvents(claimId: string): Promise<{ id: number; actor_role: string; event: string; note: string | null; created_at: string; }[]> {
  const { claims, store } = await fb();
  await requireRole("admin");
  return (await claims.adminClaimEvents(store, claimId)) as never;
}

export async function countClaimsNeedingDecision(): Promise<number> {
  const { claims, store } = await fb();
  await requireRole("admin");
  return (await claims.countClaims(store, "needs_decision")) as never;
}

export async function countUnresolvedClaims(): Promise<number> {
  const { claims, store } = await fb();
  await requireRole("admin");
  return (await claims.countClaims(store, "unresolved")) as never;
}

async function fb() {
  const [claims, runtime] = await Promise.all([import("../orders-firebase/claims"), import("../orders-firebase/runtime")]);
  return { claims, store: runtime.orderDeps().store };
}
