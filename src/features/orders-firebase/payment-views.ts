// Buyer-side payment reads on the Store, in the shape of the Supabase queries in
// src/features/payments/queries.ts.

import type { Store } from "@/lib/store/types";

const idOf = (path: string) => path.split("/").at(-1)!;

export async function getBuyerCreditBalance(store: Store, buyerId: string) {
  return ((await store.get(`creditBalances/${buyerId}`))?.balanceKesCents as number | undefined) ?? 0;
}

export async function countPendingPayments(store: Store) {
  return (await store.query({ collection: "payments", where: [["status", "pending"]], limit: 1000 })).length;
}

export async function listPaymentRequests(store: Store, buyerId: string, orderId: string) {
  const found = await store.query({ collection: "paymentRequests", where: [["orderId", orderId], ["buyerId", buyerId]], limit: 100 });
  return found
    .map((f) => ({
      id: idOf(f.path),
      provider: f.data.provider as string,
      method_name: f.data.methodName as string,
      currency: f.data.currency as string,
      receiver: f.data.receiver as string,
      instructions: (f.data.instructions as string) ?? "",
      amount: Number(f.data.amount),
      settles_kes_cents: f.data.settlesKesCents as number,
      created_at: f.data.createdAt as string,
      superseded_at: (f.data.supersededAt as string | null) ?? null,
    }))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 20);
}

export async function listBuyerPayments(store: Store, buyerId: string, orderId?: string, limit = 50) {
  const found = await store.query({
    collection: "payments",
    where: orderId ? [["buyerId", buyerId], ["orderId", orderId]] : [["buyerId", buyerId]],
    orderBy: ["createdAt", "desc"],
    limit,
  });
  const rows = [];
  for (const f of found) {
    const order = await store.get(`orders/${f.data.orderId as string}`);
    rows.push({
      id: idOf(f.path),
      order_id: f.data.orderId as string,
      status: f.data.status as string,
      provider: f.data.provider as string,
      provider_transaction_id: f.data.providerTransactionId as string,
      currency: f.data.currency as string,
      expected_amount: Number(f.data.expectedAmount),
      failure_reason: (f.data.failureReason as string | null) ?? null,
      evidence_storage_path: (f.data.evidenceStoragePath as string | null) ?? null,
      created_at: f.data.createdAt as string,
      verified_at: (f.data.verifiedAt as string | null) ?? null,
      orders: { order_number: (order?.orderNumber as number) ?? 0 },
    });
  }
  return rows;
}

export async function listCreditEntries(store: Store, buyerId: string, limit = 50) {
  const found = await store.query({ collection: "creditLedger", where: [["buyerId", buyerId]], orderBy: ["at", "desc"], limit });
  const rows = [];
  for (const f of found) {
    const orderId = f.data.orderId as string | null;
    const order = orderId ? await store.get(`orders/${orderId}`) : null;
    rows.push({
      id: idOf(f.path),
      amount_kes_cents: f.data.amountKesCents as number,
      entry_type: f.data.entryType as string,
      order_id: orderId,
      external_reference: (f.data.externalReference as string | null) ?? null,
      refund_method: (f.data.refundMethod as string | null) ?? null,
      created_at: f.data.at as string,
      orders: order ? { order_number: order.orderNumber as number } : null,
    });
  }
  return rows;
}
