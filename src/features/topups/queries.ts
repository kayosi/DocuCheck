import "server-only";

import { requireRole } from "@/features/auth/session";

// Both reads go through database functions that check who is asking.

async function firebaseParts() {
  const [topups, { orderDeps }] = await Promise.all([
    import("../orders-firebase/topups"),
    import("../orders-firebase/runtime"),
  ]);
  return { topups, deps: orderDeps() };
}

export async function listMyTopups(): Promise<{ claimed_amount: number; created_at: string; credited_kes_cents: number; currency: import("@/lib/db-types").Database["public"]["Enums"]["currency_code"]; decided_at: string; decision_note: string; id: string; status: string; transaction_id: string; }[]> {
  const [{ topups, deps }, buyer] = await Promise.all([firebaseParts(), requireRole("buyer")]);
  return (await topups.buyerTopups(deps, buyer.id)) as never;
}

export type TopupFilter = "pending" | "credited" | "rejected" | "all";

export async function listTopups(status: TopupFilter): Promise<{ buyer_email: string; buyer_id: string; buyer_name: string; claimed_amount: number; created_at: string; currency: import("@/lib/db-types").Database["public"]["Enums"]["currency_code"]; decided_at: string; decision_note: string; id: string; payer_note: string; record_amount: number; record_currency: string; record_id: string; record_paid_at: string; record_payer: string; record_receiver: string; record_used: boolean; status: string; transaction_id: string; }[]> {
  const [{ topups, deps }] = await Promise.all([firebaseParts(), requireRole("admin")]);
  return (await topups.adminTopups(deps, status)) as never;
}
