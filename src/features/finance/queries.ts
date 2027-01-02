import "server-only";

import { store } from "@/lib/firebase/admin";

import * as views from "../orders-firebase/finance-views";

import type { PaymentStatus } from "@/features/payments/status";

// Administrator reads. Row level security gives these tables to nobody else.

export const QUEUE_LIMIT = 50;
export const PAGE_SIZE = 25;

/** Oldest first: the longest wait is the most urgent. */
export async function listPendingPayments(): Promise<{ id: string; order_id: string; buyer_id: string; status: "pending" | "verified" | "rejected" | "mismatch"; provider: string; provider_transaction_id: string; currency: "KES" | "USDT"; expected_amount: number; created_at: string; orders: { order_number: number; }; buyer: { full_name: string; }; }[]> {
 return (await views.listPendingPayments(store())) as never;
}

export async function listOpenMismatches(): Promise<{ id: string; order_id: string; buyer_id: string; status: "pending" | "verified" | "rejected" | "mismatch"; provider: string; provider_transaction_id: string; currency: "KES" | "USDT"; expected_amount: number; created_at: string; orders: { order_number: number; }; buyer: { full_name: string; }; }[]> {
 return (await views.listOpenMismatches(store())) as never;
}

/** Money received that no payment has claimed and nobody has credited. */
export async function listUnclaimedRecords(): Promise<{ id: string | null; transaction_id: string | null; currency: string | null; amount: number | null; receiver: string | null; paid_at: string | null; source: "provider_record" | "admin_manual" | null; payer_name: string | null; }[]> {
 return (await views.listUnclaimedRecords(store())) as never;
}

export async function listDuplicateAttempts(): Promise<{ id: number; entity_id: string; metadata: NonNullable<import("@/lib/db-types").Json>; created_at: string; actor: { full_name: string; } | null; }[]> {
 return (await views.listDuplicateAttempts(store())) as never;
}

export async function pagePayments(status: PaymentStatus | null, page: number): Promise<{ payments: { id: string; order_id: string; buyer_id: string; status: "pending" | "verified" | "rejected" | "mismatch"; provider: string; provider_transaction_id: string; currency: "KES" | "USDT"; expected_amount: number; created_at: string; orders: { order_number: number; }; buyer: { full_name: string; }; }[]; hasOlder: boolean; }> {
 return (await views.pagePayments(store(), status, page)) as never;
}

export async function getProviderSyncState(): Promise<{ last_attempt_at: string | null; last_success_at: string | null; last_error: string | null; next_allowed_at: string; } | null> {
 return (await views.getProviderSyncState(store())) as never;
}

export async function getAdminPayment(paymentId: string): Promise<{ id: string; order_id: string; buyer_id: string; status: "pending" | "verified" | "rejected" | "mismatch"; provider: string; provider_transaction_id: string; currency: "KES" | "USDT"; expected_amount: number; expected_receiver: string; failure_reason: string | null; evidence_storage_path: string | null; created_at: string; verified_at: string | null; verification_source: "provider_record" | "admin_manual" | null; provider_record_id: string | null; orders: { order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; created_at: string; buyer_deadline_at: string; }; buyer: { full_name: string; }; reviewer: { full_name: string; } | null; payment_reviews: { note: string; created_at: string; } | null; } | null> {
 return (await views.getAdminPayment(store(), paymentId)) as never;
}

/** The trusted record with this transaction id, whatever its letter case. */
export async function getRecordByTransactionId(transactionId: string): Promise<{ id: string; provider: string; transaction_id: string; currency: string; amount: number; receiver: string; paid_at: string; source: "provider_record" | "admin_manual"; payer_name: string | null; note: string | null; provider_transaction_uses: { used_as: string; payment_id: string | null; buyer_id: string; } | null; } | null> {
 return (await views.getRecordByTransactionId(store(), transactionId)) as never;
}

/** The screenshot attached to a payment, and where else the same file was used. */
export async function getEvidenceDetails(paymentId: string): Promise<{ mimeType: string; reusedElsewhere: number; } | null> {
 return (await views.getEvidenceDetails(store(), paymentId)) as never;
}

export async function quoteRecordCredit(recordId: string, buyerId: string): Promise<number> {
 return (await views.quoteRecordCredit(store(), recordId, buyerId)) as never;
}

export async function findBuyers(search: string): Promise<{ balance_kes_cents: number; buyer_id: string; email: string; full_name: string; phone: string; }[]> {
 return (await views.findBuyers(store(), search)) as never;
}

export async function getBuyerName(buyerId: string): Promise<{ id: string; full_name: string; } | null> {
 return (await views.getBuyerName(store(), buyerId)) as never;
}

/** The administrator's notes on a buyer's credit entries, by entry id. */
export async function getCreditNotes(buyerId: string): Promise<Map<number, string>> {
 return (await views.getCreditNotes(store(), buyerId)) as never;
}

export async function getLedgerBalances(): Promise<Partial<Record<"cash" | "order_funds" | "buyer_receivable" | "buyer_credit" | "seller_payable" | "sales" | "seller_cost" | "credit_adjustments", number>>> {
 return (await views.getLedgerBalances(store())) as never;
}

export async function runLedgerCheck(): Promise<{ check_name: string; difference_count: number; passed: boolean; }[]> {
 return (await views.runLedgerCheck(store())) as never;
}

export async function pageJournal(page: number): Promise<{ entries: { id: number; event: "cancellation_credit" | "payment_received" | "credit_spent" | "money_credited" | "credit_adjusted" | "cash_refunded" | "sale" | "seller_earning" | "seller_earning_reversed" | "seller_payout" | "debt_cancelled" | "subscription_sale"; created_at: string; currency: string | null; currency_amount: number | null; orders: { order_number: number; } | null; buyer: { full_name: string; } | null; seller: { full_name: string; } | null; ledger_lines: { account: "cash" | "order_funds" | "buyer_receivable" | "buyer_credit" | "seller_payable" | "sales" | "seller_cost" | "credit_adjustments"; amount_kes_cents: number; }[]; }[]; hasOlder: boolean; }> {
 return (await views.pageJournal(store(), page)) as never;
}

/** One order with its money, for the administrator. */
export async function getAdminOrder(orderId: string): Promise<{ id: string; order_number: number; status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; access_basis: "verified_payment" | "pay_later" | "website_credit" | null; buyer_id: string; buyer_deadline_at: string; created_at: string; cancelled_at: string | null; cancellation_reason: string | null; service_types: { name: string; }; buyer: { full_name: string; }; seller: { full_name: string; } | null; order_charges: { price_kes_cents: number; price_usdt: number; kes_per_usdt: number; credit_applied_kes_cents: number; settled_at: string | null; voided_at: string | null; } | null; payments: { id: string; status: "pending" | "verified" | "rejected" | "mismatch"; provider_transaction_id: string; currency: "KES" | "USDT"; expected_amount: number; created_at: string; }[]; order_status_history: { id: number; to_status: "cancelled" | "awaiting_payment" | "available" | "assigned" | "delivered" | "completed"; reason: string | null; created_at: string; }[]; } | null> {
 return (await views.getAdminOrder(store(), orderId)) as never;
}
