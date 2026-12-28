import "server-only";

import { backend } from "@/lib/backend";
import { unwrap, unwrapCount } from "@/lib/errors";
import { store } from "@/lib/firebase/admin";

import * as views from "../orders-firebase/payment-views";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const HISTORY_LIMIT = 50;

/** Website credit in KES cents. Zero when the buyer has no ledger entries. */
export async function getBuyerCreditBalance(buyerId: string): Promise<number> {
  if (backend() === "firebase") return (await views.getBuyerCreditBalance(store(), buyerId)) as never;
  return getBuyerCreditBalanceSupabase(buyerId);
}

async function getBuyerCreditBalanceSupabase(buyerId: string): Promise<number> {
  const supabase = await createSupabaseServerClient();
  const row = unwrap(
    "load credit balance",
    await supabase
      .from("buyer_credit_balances")
      .select("balance_kes_cents")
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  );
  return row?.balance_kes_cents ?? 0;
}

export async function getPayLaterStatus(buyerId: string) {
  if (backend() === "firebase") {
    return (((await store().get(`payLaterAccounts/${buyerId}`))?.status as string | undefined) ?? null) as never;
  }
  const supabase = await createSupabaseServerClient();
  const row = unwrap(
    "load pay later status",
    await supabase
      .from("pay_later_accounts")
      .select("status")
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  );
  return row?.status ?? null;
}

export async function countPendingPayments() {
  if (backend() === "firebase") return (await views.countPendingPayments(store())) as never;
  return countPendingPaymentsSupabase();
}

async function countPendingPaymentsSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrapCount(
    "count pending payments",
    await supabase
      .from("payments")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
  );
}

/**
 * How the buyer was told to pay this order, newest first: the current details and
 * any they replaced, which someone may already have paid.
 */
export async function listPaymentRequests(buyerId: string, orderId: string) {
  if (backend() === "firebase") return (await views.listPaymentRequests(store(), buyerId, orderId)) as never;
  return listPaymentRequestsSupabase(buyerId, orderId);
}

async function listPaymentRequestsSupabase(buyerId: string, orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list payment requests",
    await supabase
      .from("payment_requests")
      .select(
        `id, provider, method_name, currency, receiver, instructions, amount,
         settles_kes_cents, created_at, superseded_at`,
      )
      .eq("order_id", orderId)
      .eq("buyer_id", buyerId)
      .order("created_at", { ascending: false })
      .limit(20),
  );
}

const HISTORY_ROW = `id, order_id, status, provider, provider_transaction_id, currency,
  expected_amount, failure_reason, evidence_storage_path, created_at, verified_at,
  orders ( order_number )` as const;

export async function listBuyerPayments(buyerId: string, orderId?: string) {
  if (backend() === "firebase") return (await views.listBuyerPayments(store(), buyerId, orderId)) as never;
  return listBuyerPaymentsSupabase(buyerId, orderId);
}

async function listBuyerPaymentsSupabase(buyerId: string, orderId?: string) {
  const supabase = await createSupabaseServerClient();
  let query = supabase.from("payments").select(HISTORY_ROW).eq("buyer_id", buyerId);
  if (orderId) query = query.eq("order_id", orderId);
  return unwrap(
    "list buyer payments",
    await query.order("created_at", { ascending: false }).limit(HISTORY_LIMIT),
  );
}

export async function listCreditEntries(buyerId: string) {
  if (backend() === "firebase") return (await views.listCreditEntries(store(), buyerId)) as never;
  return listCreditEntriesSupabase(buyerId);
}

async function listCreditEntriesSupabase(buyerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list credit entries",
    await supabase
      .from("credit_ledger")
      .select(
        `id, amount_kes_cents, entry_type, order_id, external_reference, refund_method,
         created_at, orders ( order_number )`,
      )
      .eq("buyer_id", buyerId)
      .order("id", { ascending: false })
      .limit(HISTORY_LIMIT),
  );
}
