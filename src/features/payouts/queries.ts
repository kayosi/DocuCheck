import "server-only";

import { requireRole } from "@/features/auth/session";

async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/earnings-ops"), import("../orders-firebase/runtime")]);
  await requireRole("admin");
  return { views, store: runtime.orderDeps().store };
}

export async function listSellerBalances(): Promise<{ held_kes_cents: number; last_payout_at: string; paid_kes_cents: number; payable_kes_cents: number; seller_id: string; seller_name: string; status: string; }[]> {
  const { views, store } = await fbStore();
  return (await views.adminSellerBalances(store)) as never;
}

export async function listPayouts(): Promise<{ amount_kes_cents: number; external_reference: string; id: string; method: string; note: string; paid_at: string; seller_id: string; seller_name: string; }[]> {
  const { views, store } = await fbStore();
  return (await views.adminPayoutHistory(store, 50)) as never;
}
