import "server-only";

import { store } from "@/lib/firebase/admin";

import * as views from "../orders-firebase/payment-views";

export const HISTORY_LIMIT = 50;

/** Website credit in KES cents. Zero when the buyer has no ledger entries. */
export async function getBuyerCreditBalance(buyerId: string): Promise<number> {
 return (await views.getBuyerCreditBalance(store(), buyerId)) as never;
}

export async function getPayLaterStatus(buyerId: string): Promise<"approved" | "suspended" | "revoked" | null> {
  return (((await store().get(`payLaterAccounts/${buyerId}`))?.status as string | undefined) ?? null) as never;
}

export async function countPendingPayments(): Promise<number> {
 return (await views.countPendingPayments(store())) as never;
}

/**
 * How the buyer was told to pay this order, newest first: the current details and
 * any they replaced, which someone may already have paid.
 */
export async function listPaymentRequests(buyerId: string, orderId: string): Promise<{ id: string; provider: string; method_name: string; currency: "KES" | "USDT"; receiver: string; instructions: string; amount: number; settles_kes_cents: number; created_at: string; superseded_at: string | null; }[]> {
 return (await views.listPaymentRequests(store(), buyerId, orderId)) as never;
}

export async function listBuyerPayments(buyerId: string, orderId?: string): Promise<{ id: string; order_id: string; status: "pending" | "verified" | "rejected" | "mismatch"; provider: string; provider_transaction_id: string; currency: "KES" | "USDT"; expected_amount: number; failure_reason: string | null; evidence_storage_path: string | null; created_at: string; verified_at: string | null; orders: { order_number: number; }; }[]> {
 return (await views.listBuyerPayments(store(), buyerId, orderId)) as never;
}

export async function listCreditEntries(buyerId: string): Promise<{ id: number; amount_kes_cents: number; entry_type: "cancellation_credit" | "order_spend" | "admin_adjustment" | "cash_refund" | "payment_credit" | "subscription_spend"; order_id: string | null; external_reference: string | null; refund_method: string | null; created_at: string; orders: { order_number: number; } | null; }[]> {
 return (await views.listCreditEntries(store(), buyerId)) as never;
}
