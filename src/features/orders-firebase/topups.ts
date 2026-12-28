// Credit top-ups on the Store. A buyer says they sent money; the administrator
// credits it only once a payment record (from the provider or recorded by hand)
// confirms it, and the credit is worth the record, never what the buyer typed.
// Ports of buyer_request_topup, buyer_topups, admin_topups, admin_fulfil_topup,
// admin_fulfil_topup_with_receipt and admin_reject_topup.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import { claimUnique, isClaimed, releaseUnique } from "@/lib/store/unique";
import type { Doc, Tx } from "@/lib/store/types";

import { prepareCreditRecord, recordKey } from "./credit-admin";
import { ms, notify, notifyAdmins, type Deps } from "./engine";
import { TXID, units } from "./payments";

const NS = "topup-tx";
const HOUR = 3_600_000;
const conflict = (message: string) => new AppError("CONFLICT", message);
const invalid = (message: string) => new AppError("VALIDATION", message);
const idOf = (path: string) => path.split("/").at(-1)!;

function checkNote(text: string): string {
  const value = text.trim();
  if (value.length < 5) throw invalid("Give a reason of at least 5 characters");
  if (value.length > 500) throw invalid("Use 500 characters or fewer");
  return value;
}
function checkAmount(currency: string, amount: string) {
  const a = amount.trim() && /^\d{1,9}(\.\d{1,8})?$/.test(amount.trim()) ? units(amount.trim()) : 0n;
  if (!["KES", "USDT"].includes(currency) || a <= 0n || a > 100_000_000n * 100_000_000n) throw invalid("Enter the amount you sent");
}

export async function buyerRequestTopup(
  deps: Deps, input: { buyerId: string; currency: string; amount: string; transactionId: string; payerNote: string; requestId: string },
): Promise<string> {
  const txid = input.transactionId.trim();
  const note = input.payerNote.trim();
  if (!input.requestId) throw invalid("The request could not be identified. Reload the page");
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const form = await tx.get(`topupForms/${input.requestId}`);
    if (form) {
      if (form.buyerId === input.buyerId && String(form.transactionId).toLowerCase() === txid.toLowerCase()) return form.topupId as string;
      throw conflict("This form was already used. Reload the page");
    }
    if (!TXID.test(txid)) throw invalid("Enter the transaction ID without spaces");
    checkAmount(input.currency, input.amount);
    if (note.length > 300) throw invalid("Use 300 characters or fewer");
    const mine = await tx.query({ collection: "topupRequests", where: [["buyerId", input.buyerId]], orderBy: ["createdAt", "desc"], limit: 50 });
    if (mine.filter((r) => r.data.status === "pending").length >= 3) throw new AppError("RATE_LIMITED", "You have three requests waiting. Wait for a decision");
    if (mine.filter((r) => ms(r.data.createdAt) > ms(at) - 24 * HOUR).length >= 8) throw new AppError("RATE_LIMITED", "Too many requests today. Try again tomorrow");
    const used = await tx.get(`providerTransactionUses/${recordKey(txid)}`);
    if (used) throw conflict("This transaction ID has already been used");
    if (await isClaimed(tx, NS, txid, { caseInsensitive: true })) throw conflict("This transaction ID has already been submitted");

    const id = newId();
    claimUnique(tx, NS, txid, { topupId: id }, { caseInsensitive: true });
    tx.create(`topupForms/${input.requestId}`, { topupId: id, buyerId: input.buyerId, transactionId: txid, createdAt: at });
    tx.create(`topupRequests/${id}`, {
      requestId: input.requestId, buyerId: input.buyerId, currency: input.currency, claimedAmount: input.amount.trim(), transactionId: txid,
      payerNote: note, status: "pending", decidedBy: null, decidedAt: null, decisionNote: null, creditRecordId: null, creditedKesCents: null, createdAt: at,
    });
    notifyAdmins(tx, "payment.topup_requested", "Credit top-up waiting", "A buyer asked for credit. Open Top-ups to check the payment.", `topup:${id}`, at);
    return id;
  });
}

export async function buyerTopups(deps: Deps, buyerId: string) {
  const found = await deps.store.query({ collection: "topupRequests", where: [["buyerId", buyerId]], orderBy: ["createdAt", "desc"], limit: 30 });
  return found.map((f) => ({
    id: idOf(f.path),
    currency: f.data.currency as string,
    claimed_amount: Number(f.data.claimedAmount),
    transaction_id: f.data.transactionId as string,
    status: f.data.status as string,
    // The buyer sees the reason only for a rejection.
    decision_note: f.data.status === "rejected" ? (f.data.decisionNote as string | null) : null,
    credited_kes_cents: (f.data.creditedKesCents as number | null) ?? null,
    created_at: f.data.createdAt as string,
    decided_at: (f.data.decidedAt as string | null) ?? null,
  }));
}

export async function adminTopups(deps: Deps, status: string) {
  if (!["pending", "credited", "rejected", "all"].includes(status)) throw invalid("Choose a status");
  const found = await deps.store.query({
    collection: "topupRequests", where: status === "all" ? [] : [["status", status]], orderBy: ["createdAt", "desc"], limit: 100,
  });
  const rows = [];
  for (const f of found) {
    const buyer = await deps.store.get(`users/${f.data.buyerId as string}`);
    const recordId = recordKey(f.data.transactionId as string);
    const [record, use] = await Promise.all([deps.store.get(`providerTransactions/${recordId}`), deps.store.get(`providerTransactionUses/${recordId}`)]);
    rows.push({
      id: idOf(f.path), buyer_id: f.data.buyerId as string, buyer_name: (buyer?.fullName as string) ?? "", buyer_email: (buyer?.email as string | null) ?? null,
      currency: f.data.currency as string, claimed_amount: Number(f.data.claimedAmount), transaction_id: f.data.transactionId as string,
      payer_note: f.data.payerNote as string, status: f.data.status as string, decision_note: (f.data.decisionNote as string | null) ?? null,
      created_at: f.data.createdAt as string, decided_at: (f.data.decidedAt as string | null) ?? null,
      record_id: record ? recordId : null, record_currency: (record?.currency as string | undefined) ?? null,
      record_amount: record ? Number(record.amount) : null, record_receiver: (record?.receiver as string | undefined) ?? null,
      record_paid_at: (record?.paidAt as string | undefined) ?? null, record_payer: (record?.payerName as string | null | undefined) ?? null,
      record_used: !!use,
    });
  }
  return rows;
}

async function pendingRequest(tx: Tx, topupId: string): Promise<Doc> {
  const req = await tx.get(`topupRequests/${topupId}`);
  if (!req) throw new AppError("NOT_FOUND", "Request not found");
  if (req.status !== "pending") throw conflict("This request has already been decided");
  return req;
}

function credited(tx: Tx, topupId: string, req: Doc, input: { adminId: string; note: string; recordId: string; value: number; at: string }) {
  tx.update(`topupRequests/${topupId}`, {
    status: "credited", decidedBy: input.adminId, decidedAt: input.at, decisionNote: input.note, creditRecordId: input.recordId, creditedKesCents: input.value,
  });
  notify(tx, req.buyerId as string, "payment.topup_credited", "Credit added", "Your payment was confirmed and credit was added to your account.", `topup-credited:${topupId}`, input.at);
  writeAudit(tx, { actorId: input.adminId, action: "topup.credited", entityType: "topupRequests", entityId: topupId, details: { amountKesCents: input.value }, at: input.at });
}

/** Credits the top-up from the payment record that has its transaction ID. */
export async function adminFulfilTopup(deps: Deps, input: { adminId: string; topupId: string; note: string }): Promise<number> {
  const note = checkNote(input.note);
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const req = await pendingRequest(tx, input.topupId);
    const recordId = recordKey(req.transactionId as string);
    if (!(await tx.get(`providerTransactions/${recordId}`))) {
      throw new AppError("NOT_FOUND", "No payment record has this ID yet. Record the receipt or wait for the payment");
    }
    const credit = await prepareCreditRecord(tx, { recordId, buyerId: req.buyerId as string, note, adminId: input.adminId, at });
    credit.apply();
    credited(tx, input.topupId, req, { adminId: input.adminId, note, recordId, value: credit.value, at });
    return credit.value;
  });
}

/** Records the receipt the administrator read in the payment account, then credits it. */
export async function adminFulfilTopupWithReceipt(
  deps: Deps,
  input: { adminId: string; topupId: string; note: string; currency: string; amount: string; receiver: string; paidAt: string },
): Promise<number> {
  const note = checkNote(input.note);
  const receiver = input.receiver.trim();
  const paidAt = Date.parse(input.paidAt);
  checkAmount(input.currency, input.amount);
  if (Number.isNaN(paidAt) || paidAt > deps.now().getTime() + 5 * 60_000 || receiver.length < 3 || receiver.length > 200) throw invalid("Check the payment details");
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const req = await pendingRequest(tx, input.topupId);
    const recordId = recordKey(req.transactionId as string);
    if (await tx.get(`providerTransactions/${recordId}`)) throw conflict("A payment record with this ID already exists. Use it instead");
    const fresh = {
      provider: "manual", transactionId: req.transactionId as string, currency: input.currency, amount: input.amount.trim(), receiver,
      paidAt: new Date(paidAt).toISOString(), source: "admin_manual", payerName: null, recordedBy: input.adminId, createdAt: at,
    };
    const credit = await prepareCreditRecord(tx, { recordId, buyerId: req.buyerId as string, note, adminId: input.adminId, at, fresh });
    tx.create(`providerTransactions/${recordId}`, fresh);
    credit.apply();
    credited(tx, input.topupId, req, { adminId: input.adminId, note, recordId, value: credit.value, at });
    return credit.value;
  });
}

export async function adminRejectTopup(deps: Deps, input: { adminId: string; topupId: string; reason: string }): Promise<void> {
  const reason = checkNote(input.reason);
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const req = await pendingRequest(tx, input.topupId);
    tx.update(`topupRequests/${input.topupId}`, { status: "rejected", decidedBy: input.adminId, decidedAt: at, decisionNote: reason });
    // A rejected request frees its transaction ID, as in the Supabase version.
    releaseUnique(tx, NS, req.transactionId as string, { caseInsensitive: true });
    notify(tx, req.buyerId as string, "payment.topup_rejected", "Top-up not confirmed", "We could not confirm your payment. Open Add credit to see why.", `topup-rejected:${input.topupId}`, at);
    writeAudit(tx, { actorId: input.adminId, action: "topup.rejected", entityType: "topupRequests", entityId: input.topupId, details: { reason }, at });
  });
}

