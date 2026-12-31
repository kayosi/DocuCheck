import "server-only";

import { backend } from "@/lib/backend";
import { unwrap, unwrapCount } from "@/lib/errors";
import { store } from "@/lib/firebase/admin";

import * as views from "../orders-firebase/finance-views";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type { LedgerAccount } from "./rules";
import type { PaymentStatus } from "@/features/payments/status";

// Administrator reads. Row level security gives these tables to nobody else.

export const QUEUE_LIMIT = 50;
export const PAGE_SIZE = 25;

const PAYMENT_ROW = `id, order_id, buyer_id, status, provider, provider_transaction_id,
  currency, expected_amount, created_at,
  orders ( order_number ),
  buyer:profiles!payments_buyer_id_fkey ( full_name )` as const;

/** Oldest first: the longest wait is the most urgent. */
export async function listPendingPayments() {
  if (backend() === "firebase") return (await views.listPendingPayments(store())) as never;
  return listPendingPaymentsSupabase();
}

async function listPendingPaymentsSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list pending payments",
    await supabase
      .from("payments")
      .select(PAYMENT_ROW)
      .eq("status", "pending")
      .order("created_at")
      .limit(QUEUE_LIMIT),
  );
}

export async function listOpenMismatches() {
  if (backend() === "firebase") return (await views.listOpenMismatches(store())) as never;
  return listOpenMismatchesSupabase();
}

async function listOpenMismatchesSupabase() {
  const supabase = await createSupabaseServerClient();
  const ids = unwrap(
    "list open mismatches",
    await supabase
      .from("open_payment_mismatches")
      .select("id")
      .order("created_at")
      .limit(QUEUE_LIMIT),
  ).flatMap((row) => (row.id ? [row.id] : []));
  if (ids.length === 0) return [];
  return unwrap(
    "load open mismatches",
    await supabase.from("payments").select(PAYMENT_ROW).in("id", ids).order("created_at"),
  );
}

/** Money received that no payment has claimed and nobody has credited. */
export async function listUnclaimedRecords() {
  if (backend() === "firebase") return (await views.listUnclaimedRecords(store())) as never;
  return listUnclaimedRecordsSupabase();
}

async function listUnclaimedRecordsSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list unclaimed records",
    await supabase
      .from("unused_payment_records")
      .select("id, transaction_id, currency, amount, receiver, paid_at, source, payer_name")
      .eq("claimed_by_pending_payment", false)
      .order("paid_at", { ascending: false })
      .limit(QUEUE_LIMIT),
  );
}

export async function listDuplicateAttempts() {
  if (backend() === "firebase") return (await views.listDuplicateAttempts(store())) as never;
  return listDuplicateAttemptsSupabase();
}

async function listDuplicateAttemptsSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list duplicate attempts",
    await supabase
      .from("audit_logs")
      .select(
        `id, entity_id, metadata, created_at,
         actor:profiles!audit_logs_actor_id_fkey ( full_name )`,
      )
      .eq("action", "payment.duplicate_attempt")
      .order("id", { ascending: false })
      .limit(10),
  );
}

export async function pagePayments(status: PaymentStatus | null, page: number) {
  if (backend() === "firebase") return (await views.pagePayments(store(), status, page)) as never;
  return pagePaymentsSupabase(status, page);
}

async function pagePaymentsSupabase(status: PaymentStatus | null, page: number) {
  const supabase = await createSupabaseServerClient();
  const from = (page - 1) * PAGE_SIZE;
  let query = supabase.from("payments").select(PAYMENT_ROW);
  if (status) query = query.eq("status", status);
  const rows = unwrap(
    "page payments",
    await query.order("created_at", { ascending: false }).range(from, from + PAGE_SIZE),
  );
  return { payments: rows.slice(0, PAGE_SIZE), hasOlder: rows.length > PAGE_SIZE };
}

export async function getProviderSyncState() {
  if (backend() === "firebase") return (await views.getProviderSyncState(store())) as never;
  return getProviderSyncStateSupabase();
}

async function getProviderSyncStateSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load provider sync state",
    await supabase
      .from("provider_sync_state")
      .select("last_attempt_at, last_success_at, last_error, next_allowed_at")
      .eq("provider", "binance_pay")
      .maybeSingle(),
  );
}

export async function getAdminPayment(paymentId: string) {
  if (backend() === "firebase") return (await views.getAdminPayment(store(), paymentId)) as never;
  return getAdminPaymentSupabase(paymentId);
}

async function getAdminPaymentSupabase(paymentId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load payment",
    await supabase
      .from("payments")
      .select(
        `id, order_id, buyer_id, status, provider, provider_transaction_id, currency,
         expected_amount, expected_receiver, failure_reason, evidence_storage_path,
         created_at, verified_at, verification_source, provider_record_id,
         orders ( order_number, status, created_at, buyer_deadline_at ),
         buyer:profiles!payments_buyer_id_fkey ( full_name ),
         reviewer:profiles!payments_verified_by_fkey ( full_name ),
         payment_reviews ( note, created_at )`,
      )
      .eq("id", paymentId)
      .maybeSingle(),
  );
}

const RECORD_ROW = `id, provider, transaction_id, currency, amount, receiver, paid_at,
  source, payer_name, note, provider_transaction_uses ( used_as, payment_id, buyer_id )` as const;

/** The trusted record with this transaction id, whatever its letter case. */
export async function getRecordByTransactionId(transactionId: string) {
  if (backend() === "firebase") return (await views.getRecordByTransactionId(store(), transactionId)) as never;
  return getRecordByTransactionIdSupabase(transactionId);
}

async function getRecordByTransactionIdSupabase(transactionId: string) {
  const supabase = await createSupabaseServerClient();
  // "_" and "%" are wildcards in a pattern match, and ids may contain "_".
  const pattern = transactionId.replace(/[\\%_]/g, "\\$&");
  return unwrap(
    "load payment record",
    await supabase
      .from("provider_transactions")
      .select(RECORD_ROW)
      .ilike("transaction_id", pattern)
      .maybeSingle(),
  );
}

/** The screenshot attached to a payment, and where else the same file was used. */
export async function getEvidenceDetails(paymentId: string) {
  if (backend() === "firebase") return (await views.getEvidenceDetails(store(), paymentId)) as never;
  return getEvidenceDetailsSupabase(paymentId);
}

async function getEvidenceDetailsSupabase(paymentId: string) {
  const supabase = await createSupabaseServerClient();
  const upload = unwrap(
    "load evidence",
    await supabase
      .from("payment_evidence_uploads")
      .select("sha256, mime_type")
      .eq("payment_id", paymentId)
      .maybeSingle(),
  );
  if (!upload?.sha256) return null;
  const others = unwrapCount(
    "count reused evidence",
    await supabase
      .from("payment_evidence_uploads")
      .select("id", { count: "exact", head: true })
      .eq("sha256", upload.sha256)
      .eq("status", "used")
      .neq("payment_id", paymentId),
  );
  return { mimeType: upload.mime_type, reusedElsewhere: others };
}

export async function quoteRecordCredit(recordId: string, buyerId: string) {
  if (backend() === "firebase") return (await views.quoteRecordCredit(store(), recordId, buyerId)) as never;
  return quoteRecordCreditSupabase(recordId, buyerId);
}

async function quoteRecordCreditSupabase(recordId: string, buyerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "quote record credit",
    await supabase.rpc("admin_quote_record_credit", {
      p_record_id: recordId,
      p_buyer_id: buyerId,
    }),
  );
}

export async function findBuyers(search: string) {
  if (backend() === "firebase") return (await views.findBuyers(store(), search)) as never;
  return findBuyersSupabase(search);
}

async function findBuyersSupabase(search: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "find buyers",
    await supabase.rpc("admin_find_buyers", { p_search: search.slice(0, 100) }),
  );
}

export async function getBuyerName(buyerId: string) {
  if (backend() === "firebase") return (await views.getBuyerName(store(), buyerId)) as never;
  return getBuyerNameSupabase(buyerId);
}

async function getBuyerNameSupabase(buyerId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load buyer",
    await supabase
      .from("profiles")
      .select("id, full_name")
      .eq("id", buyerId)
      .eq("role", "buyer")
      .maybeSingle(),
  );
}

/** The administrator's notes on a buyer's credit entries, by entry id. */
export async function getCreditNotes(buyerId: string) {
  if (backend() === "firebase") return (await views.getCreditNotes(store(), buyerId)) as never;
  return getCreditNotesSupabase(buyerId);
}

async function getCreditNotesSupabase(buyerId: string) {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "load credit notes",
    await supabase.rpc("admin_credit_notes", { p_buyer_id: buyerId }),
  );
  return new Map(rows.map((row) => [row.entry_id, row.note]));
}

export async function getLedgerBalances() {
  if (backend() === "firebase") return (await views.getLedgerBalances(store())) as never;
  return getLedgerBalancesSupabase();
}

async function getLedgerBalancesSupabase() {
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "load ledger balances",
    await supabase.from("ledger_balances").select("account, balance_kes_cents"),
  );
  return Object.fromEntries(
    rows.map((row) => [row.account, row.balance_kes_cents ?? 0]),
  ) as Partial<Record<LedgerAccount, number>>;
}

export async function runLedgerCheck() {
  if (backend() === "firebase") return (await views.runLedgerCheck(store())) as never;
  return runLedgerCheckSupabase();
}

async function runLedgerCheckSupabase() {
  const supabase = await createSupabaseServerClient();
  return unwrap("check ledger", await supabase.rpc("admin_ledger_check"));
}

export async function pageJournal(page: number) {
  if (backend() === "firebase") return (await views.pageJournal(store(), page)) as never;
  return pageJournalSupabase(page);
}

async function pageJournalSupabase(page: number) {
  const supabase = await createSupabaseServerClient();
  const from = (page - 1) * PAGE_SIZE;
  const rows = unwrap(
    "page journal",
    await supabase
      .from("ledger_journal")
      .select(
        `id, event, created_at, currency, currency_amount,
         orders ( order_number ),
         buyer:profiles!ledger_journal_buyer_id_fkey ( full_name ),
         seller:profiles!ledger_journal_seller_id_fkey ( full_name ),
         ledger_lines ( account, amount_kes_cents )`,
      )
      .order("id", { ascending: false })
      .range(from, from + PAGE_SIZE),
  );
  return { entries: rows.slice(0, PAGE_SIZE), hasOlder: rows.length > PAGE_SIZE };
}

/** One order with its money, for the administrator. */
export async function getAdminOrder(orderId: string) {
  if (backend() === "firebase") return (await views.getAdminOrder(store(), orderId)) as never;
  return getAdminOrderSupabase(orderId);
}

async function getAdminOrderSupabase(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "load order for administrator",
    await supabase
      .from("orders")
      .select(
        `id, order_number, status, access_basis, buyer_id, buyer_deadline_at, created_at,
         cancelled_at, cancellation_reason,
         service_types ( name ),
         buyer:profiles!orders_buyer_id_fkey ( full_name ),
         seller:profiles!orders_assigned_seller_id_fkey ( full_name ),
         order_charges ( price_kes_cents, price_usdt, kes_per_usdt,
           credit_applied_kes_cents, settled_at, voided_at ),
         payments ( id, status, provider_transaction_id, currency, expected_amount,
           created_at ),
         order_status_history ( id, to_status, reason, created_at )`,
      )
      .eq("id", orderId)
      .maybeSingle(),
  );
}
