// Administrator finance reads on the Store, in the shape of the Supabase queries in
// src/features/finance/queries.ts. The pages are unchanged: they get the same
// field names.

import { keyId } from "@/lib/store/keys";
import { LEDGER_ACCOUNTS } from "@/lib/store/ledger";
import { isClaimed } from "@/lib/store/unique";
import type { Doc, Found, Store } from "@/lib/store/types";

import { quoteRecordCredit as quote } from "./credit-admin";

export const QUEUE_LIMIT = 50;
export const PAGE_SIZE = 25;
const idOf = (path: string) => path.split("/").at(-1)!;
const num = (value: unknown) => (value === null || value === undefined ? null : Number(value));

async function names(store: Store, ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const id of new Set(ids)) {
    const user = await store.get(`users/${id}`);
    if (user) out.set(id, (user.fullName as string) ?? "");
  }
  return out;
}

async function paymentRows(store: Store, found: Found[]) {
  const buyers = await names(store, found.map((f) => f.data.buyerId as string));
  const rows = [];
  for (const f of found) {
    const order = await store.get(`orders/${f.data.orderId as string}`);
    rows.push({
      id: idOf(f.path),
      order_id: f.data.orderId as string,
      buyer_id: f.data.buyerId as string,
      status: f.data.status as string,
      provider: f.data.provider as string,
      provider_transaction_id: f.data.providerTransactionId as string,
      currency: f.data.currency as string,
      expected_amount: num(f.data.expectedAmount),
      created_at: f.data.createdAt as string,
      orders: order ? { order_number: order.orderNumber as number } : null,
      buyer: { full_name: buyers.get(f.data.buyerId as string) ?? "" },
    });
  }
  return rows;
}

/** Oldest first: the longest wait is the most urgent. */
export async function listPendingPayments(store: Store) {
  return paymentRows(store, await store.query({ collection: "payments", where: [["status", "pending"]], orderBy: ["createdAt", "asc"], limit: QUEUE_LIMIT }));
}

export async function listOpenMismatches(store: Store) {
  const found = await store.query({ collection: "payments", where: [["status", "mismatch"]], orderBy: ["createdAt", "asc"], limit: 200 });
  const open: Found[] = [];
  for (const f of found) if (!(await store.get(`paymentReviews/${idOf(f.path)}`))) open.push(f);
  return paymentRows(store, open.slice(0, QUEUE_LIMIT));
}

/** Money received that no payment has claimed and nobody has credited. */
export async function listUnclaimedRecords(store: Store) {
  const found = await store.query({ collection: "providerTransactions", orderBy: ["paidAt", "desc"], limit: 300 });
  const rows = [];
  for (const f of found) {
    if (await store.get(`providerTransactionUses/${idOf(f.path)}`)) continue;
    if (await isClaimed(store, "payment-tx", f.data.transactionId as string, { caseInsensitive: true })) continue;
    rows.push({
      id: idOf(f.path),
      transaction_id: f.data.transactionId as string,
      currency: f.data.currency as string,
      amount: num(f.data.amount) as number,
      receiver: f.data.receiver as string,
      paid_at: f.data.paidAt as string,
      source: f.data.source as string,
      payer_name: (f.data.payerName as string | null) ?? null,
    });
    if (rows.length >= QUEUE_LIMIT) break;
  }
  return rows;
}

export async function listDuplicateAttempts(store: Store) {
  const found = await store.query({ collection: "auditLogs", where: [["action", "payment.duplicate_attempt"]], orderBy: ["at", "desc"], limit: 10 });
  const actors = await names(store, found.map((f) => f.data.actorId as string));
  return found.map((f) => ({
    id: idOf(f.path),
    entity_id: f.data.entityId as string,
    metadata: { transaction_id: (f.data.details as Doc | undefined)?.transactionId ?? null },
    created_at: f.data.at as string,
    actor: { full_name: actors.get(f.data.actorId as string) ?? "" },
  }));
}

export async function pagePayments(store: Store, status: string | null, page: number) {
  const want = page * PAGE_SIZE + 1;
  const found = await store.query({
    collection: "payments", where: status ? [["status", status]] : [], orderBy: ["createdAt", "desc"], limit: want,
  });
  const slice = found.slice((page - 1) * PAGE_SIZE);
  return { payments: await paymentRows(store, slice.slice(0, PAGE_SIZE)), hasOlder: slice.length > PAGE_SIZE };
}

export async function getProviderSyncState(store: Store) {
  const s = await store.get("providerSync/binance_pay");
  if (!s) return null;
  return {
    last_attempt_at: (s.lastAttemptAt as string | null) ?? null,
    last_success_at: (s.lastSuccessAt as string | null) ?? null,
    last_error: (s.lastError as string | null) ?? null,
    next_allowed_at: (s.nextAllowedAt as string | null) ?? null,
  };
}

export async function getAdminPayment(store: Store, paymentId: string) {
  const p = await store.get(`payments/${paymentId}`);
  if (!p) return null;
  const [order, review] = await Promise.all([store.get(`orders/${p.orderId as string}`), store.get(`paymentReviews/${paymentId}`)]);
  const people = await names(store, [p.buyerId as string, ...(p.verifiedBy ? [p.verifiedBy as string] : [])]);
  return {
    id: paymentId,
    order_id: p.orderId as string,
    buyer_id: p.buyerId as string,
    status: p.status as string,
    provider: p.provider as string,
    provider_transaction_id: p.providerTransactionId as string,
    currency: p.currency as string,
    expected_amount: num(p.expectedAmount),
    expected_receiver: p.expectedReceiver as string,
    failure_reason: (p.failureReason as string | null) ?? null,
    evidence_storage_path: (p.evidenceStoragePath as string | null) ?? null,
    created_at: p.createdAt as string,
    verified_at: (p.verifiedAt as string | null) ?? null,
    verification_source: (p.verificationSource as string | null) ?? null,
    provider_record_id: (p.providerRecordId as string | null) ?? null,
    orders: order
      ? { order_number: order.orderNumber as number, status: order.status as string, created_at: order.createdAt as string, buyer_deadline_at: order.buyerDeadlineAt as string }
      : null,
    buyer: { full_name: people.get(p.buyerId as string) ?? "" },
    reviewer: p.verifiedBy ? { full_name: people.get(p.verifiedBy as string) ?? "" } : null,
    payment_reviews: review ? [{ note: review.note as string, created_at: review.createdAt as string }] : [],
  };
}

export async function getRecordByTransactionId(store: Store, transactionId: string) {
  const id = keyId(`ptx:${transactionId.toLowerCase()}`);
  const r = await store.get(`providerTransactions/${id}`);
  if (!r) return null;
  const use = await store.get(`providerTransactionUses/${id}`);
  return {
    id,
    provider: r.provider as string,
    transaction_id: r.transactionId as string,
    currency: r.currency as string,
    amount: num(r.amount) as number,
    receiver: r.receiver as string,
    paid_at: r.paidAt as string,
    source: r.source as string,
    payer_name: (r.payerName as string | null) ?? null,
    note: null,
    provider_transaction_uses: use
      ? [{ used_as: use.usedAs as string, payment_id: (use.paymentId as string | null) ?? null, buyer_id: (use.buyerId as string | null) ?? null }]
      : [],
  };
}

export { getEvidenceDetails } from "./evidence";

export async function quoteRecordCredit(store: Store, recordId: string, buyerId: string) {
  return quote({ store, now: () => new Date() }, recordId, buyerId);
}

/** Buyers by name, email or phone; with no text, those who have had credit. */
export async function findBuyers(store: Store, search: string) {
  const term = search.slice(0, 100).trim().toLowerCase();
  const buyers = await store.query({ collection: "users", where: [["role", "buyer"]], orderBy: ["createdAt", "desc"], limit: 500 });
  const out = [];
  for (const b of buyers) {
    const id = idOf(b.path);
    const balance = ((await store.get(`creditBalances/${id}`))?.balanceKesCents as number | undefined) ?? null;
    const matches = term === ""
      ? balance !== null
      : [b.data.fullName, b.data.email, b.data.phone].some((v) => typeof v === "string" && v.toLowerCase().includes(term)) || id === term;
    if (!matches) continue;
    out.push({
      buyer_id: id, full_name: (b.data.fullName as string) ?? "", email: (b.data.email as string | null) ?? null,
      phone: (b.data.phone as string | null) ?? null, balance_kes_cents: balance ?? 0,
    });
  }
  return out.sort((a, b) => b.balance_kes_cents - a.balance_kes_cents).slice(0, 50);
}

export async function getBuyerName(store: Store, buyerId: string) {
  const u = await store.get(`users/${buyerId}`);
  return u && u.role === "buyer" ? { id: buyerId, full_name: (u.fullName as string) ?? "" } : null;
}

export async function getCreditNotes(store: Store, buyerId: string) {
  const found = await store.query({ collection: "creditLedger", where: [["buyerId", buyerId]], orderBy: ["at", "desc"], limit: 200 });
  return new Map(found.flatMap((f) => (f.data.note ? [[idOf(f.path), f.data.note as string] as const] : [])));
}

export async function getLedgerBalances(store: Store) {
  const out: Record<string, number> = {};
  for (const account of LEDGER_ACCOUNTS) {
    out[account] = await store.sum({ collection: "journalLines", where: [["account", account]] }, "amountKesCents");
  }
  return out;
}

/** Cross-checks the journal against the records it was posted from. */
export async function runLedgerCheck(store: Store) {
  const lines = await store.query({ collection: "journalLines" });
  const perJournal = new Map<string, { sum: number; count: number }>();
  for (const { data } of lines) {
    const id = data.journalId as string;
    const entry = perJournal.get(id) ?? { sum: 0, count: 0 };
    entry.sum += data.amountKesCents as number;
    entry.count += 1;
    perJournal.set(id, entry);
  }
  const journals = await store.query({ collection: "journal" });
  const keys = new Set(journals.map((j) => j.data.key as string));
  const unbalanced = journals.filter((j) => {
    const e = perJournal.get(idOf(j.path));
    return !e || e.count < 2 || e.sum !== 0;
  }).length;
  const verified = await store.query({ collection: "payments", where: [["status", "verified"]] });
  const credits = await store.query({ collection: "creditLedger" });
  const ledgerCredit = -(await store.sum({ collection: "journalLines", where: [["account", "buyer_credit"]] }, "amountKesCents"));
  const entriesTotal = credits.reduce((total, c) => total + (c.data.amountKesCents as number), 0);
  const result = (name: string, problems: number) => ({ check_name: name, passed: problems === 0, difference_count: problems });
  return [
    result("entries_balance", unbalanced),
    result("verified_payments_posted", verified.filter((p) => !keys.has(`payment:${idOf(p.path)}`)).length),
    result("credit_entries_posted", credits.filter((c) => !keys.has(`credit:${idOf(c.path)}`)).length),
    result("credit_balance_matches", ledgerCredit === entriesTotal ? 0 : 1),
  ];
}

export async function pageJournal(store: Store, page: number) {
  const found = await store.query({ collection: "journal", orderBy: ["at", "desc"], limit: page * PAGE_SIZE + 1 });
  const slice = found.slice((page - 1) * PAGE_SIZE);
  const entries = [];
  for (const j of slice.slice(0, PAGE_SIZE)) {
    const id = idOf(j.path);
    const lines = await store.query({ collection: "journalLines", where: [["journalId", id]] });
    const order = j.data.orderId ? await store.get(`orders/${j.data.orderId as string}`) : null;
    const people = await names(store, [j.data.buyerId, j.data.sellerId].filter((v): v is string => typeof v === "string"));
    entries.push({
      id,
      event: j.data.event as string,
      created_at: j.data.at as string,
      currency: (j.data.currency as string | null) ?? null,
      currency_amount: num(j.data.currencyAmount),
      orders: order ? { order_number: order.orderNumber as number } : null,
      buyer: j.data.buyerId ? { full_name: people.get(j.data.buyerId as string) ?? "" } : null,
      seller: j.data.sellerId ? { full_name: people.get(j.data.sellerId as string) ?? "" } : null,
      ledger_lines: lines.map((l) => ({ account: l.data.account as string, amount_kes_cents: l.data.amountKesCents as number })),
    });
  }
  return { entries, hasOlder: slice.length > PAGE_SIZE };
}

/** One order with its money, for the administrator. */
export async function getAdminOrder(store: Store, orderId: string) {
  const o = await store.get(`orders/${orderId}`);
  if (!o) return null;
  const [type, payments, history] = await Promise.all([
    store.get(`serviceTypes/${o.serviceTypeId as string}`),
    store.query({ collection: "payments", where: [["orderId", orderId]], orderBy: ["createdAt", "desc"], limit: 50 }),
    store.query({ collection: `orders/${orderId}/history`, orderBy: ["at", "asc"], limit: 200 }),
  ]);
  const people = await names(store, [o.buyerId as string, ...(o.assignedSellerId ? [o.assignedSellerId as string] : [])]);
  const c = (o.charge ?? null) as Doc | null;
  return {
    id: orderId,
    order_number: o.orderNumber as number,
    status: o.status as string,
    access_basis: (o.accessBasis as string | null) ?? null,
    buyer_id: o.buyerId as string,
    buyer_deadline_at: o.buyerDeadlineAt as string,
    created_at: o.createdAt as string,
    cancelled_at: (o.cancelledAt as string | null) ?? null,
    cancellation_reason: (o.cancellationReason as string | null) ?? null,
    service_types: type ? { name: type.name as string } : null,
    buyer: { full_name: people.get(o.buyerId as string) ?? "" },
    seller: o.assignedSellerId ? { full_name: people.get(o.assignedSellerId as string) ?? "" } : null,
    order_charges: c
      ? {
          price_kes_cents: c.priceKesCents as number, price_usdt: c.priceUsdt as string, kes_per_usdt: Number(c.kesPerUsdt),
          credit_applied_kes_cents: (c.creditAppliedKesCents as number) ?? 0, settled_at: (c.settledAt as string | null) ?? null,
          voided_at: (c.voidedAt as string | null) ?? null,
        }
      : null,
    payments: payments.map((p) => ({
      id: idOf(p.path), status: p.data.status as string, provider_transaction_id: p.data.providerTransactionId as string,
      currency: p.data.currency as string, expected_amount: num(p.data.expectedAmount), created_at: p.data.createdAt as string,
    })),
    order_status_history: history.map((h, i) => ({ id: i + 1, to_status: h.data.to as string, reason: (h.data.reason as string) || null, created_at: h.data.at as string })),
  };
}

