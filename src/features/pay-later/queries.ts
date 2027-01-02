import "server-only";

import { requireRole } from "@/features/auth/session";

/** The buyer's own pay-later standing. Always one row. */
export async function getBuyerPayLater(): Promise<{ max_unpaid: number; next_due_at: string; overdue: number; reason: string; repeat_buyer: boolean; status: string; unpaid: number; } | null> {
  const [{ pl, deps }, buyer] = await Promise.all([firebaseParts(), requireRole("buyer")]);
  return (await pl.buyerPayLater(deps, buyer.id)) as never;
}

export async function listPayLaterAccounts(): Promise<{ buyer_id: string; buyer_name: string; next_due_at: string; outstanding_kes_cents: number; overdue: number; paid_orders: number; repeat_buyer: boolean; status: string; status_reason: string; unpaid: number; }[]> {
  const { pl, deps } = await firebaseParts();
  return (await pl.adminPayLaterAccounts(deps)) as never;
}

export async function listUnpaidPayLater(): Promise<{ amount_kes_cents: number; buyer_id: string; buyer_name: string; delivered_at: string; order_id: string; order_number: number; payment_due_at: string; status: string; }[]> {
  const { pl, deps } = await firebaseParts();
  return (await pl.adminUnpaidPayLater(deps)) as never;
}

/** What the buyer's "ask for pay later" button should show. Always one row. */
export async function getPayLaterRequestState(): Promise<{ blocked_reason: string; can_request: boolean; declined_note: string; is_open: boolean; } | null> {
  const [{ pl, deps }, buyer] = await Promise.all([firebaseParts(), requireRole("buyer")]);
  return (await pl.buyerPayLaterRequest(deps, buyer.id)) as never;
}

export async function listPayLaterRequests(): Promise<{ buyer_id: string; buyer_name: string; created_at: string; overdue: number; paid_orders: number; request_id: string; unpaid: number; }[]> {
  const { pl, deps } = await firebaseParts();
  return (await pl.adminPayLaterRequests(deps)) as never;
}

async function firebaseParts() {
  const [pl, { orderDeps }] = await Promise.all([import("../orders-firebase/pay-later"), import("../orders-firebase/runtime")]);
  return { pl, deps: orderDeps() };
}
