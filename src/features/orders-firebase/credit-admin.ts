// Administrator credit operations on the Store: credit money that no order could
// accept, record a receipt, adjust credit, record a cash refund already sent, and
// cancel an order with full credit. Ports of admin_credit_record,
// admin_record_receipt, admin_adjust_credit, admin_record_cash_refund and
// admin_cancel_order. Every step is audited and posted to the ledger in the same
// transaction; nothing here edits or deletes an existing financial record.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { keyId } from "@/lib/store/keys";
import { prepareCreditEntry } from "@/lib/store/ledger";
import { claimUnique, isClaimed } from "@/lib/store/unique";
import type { Doc, Tx } from "@/lib/store/types";

import { prepareCancel, type Deps } from "./engine";
import { TXID, units } from "./payments";

const invalid = (message: string) => new AppError("VALIDATION", message);
const conflict = (message: string) => new AppError("CONFLICT", message);
export const recordKey = (transactionId: string) => keyId(`ptx:${transactionId.toLowerCase()}`);
const PAYMENT_TX = "payment-tx";
const REFUND_REF = "refund-ref";

function note(text: string): string {
  const value = text.trim();
  if (value.length < 5) throw invalid("Write a note of at least 5 characters");
  if (value.length > 500) throw invalid("Use 500 characters or fewer");
  return value;
}

async function requireBuyer(tx: Tx, buyerId: string) {
  const user = await tx.get(`users/${buyerId}`);
  if (!user || user.role !== "buyer") throw invalid("Choose a buyer account");
}

/** What money is worth in KES cents, rounded down. Exact decimals, no floating point. */
export function valueKesCents(currency: string, amount: string, kesPerUsdt: string): number | null {
  const a = units(amount);
  if (currency === "KES") return Number((a * 100n) / 100_000_000n);
  if (currency === "USDT") return Number((a * units(kesPerUsdt) * 100n) / 10_000_000_000_000_000n);
  return null;
}

/** The rate the buyer was quoted for this transaction when they submitted it, otherwise today's. */
async function rateFor(tx: Tx, transactionId: string, buyerId: string): Promise<string> {
  const paid = await tx.query({ collection: "payments", where: [["buyerId", buyerId], ["providerTransactionId", transactionId]] });
  const latest = paid.sort((x, y) => String(y.data.createdAt).localeCompare(String(x.data.createdAt)))[0];
  if (latest) {
    const order = await tx.get(`orders/${latest.data.orderId as string}`);
    const quoted = (order?.charge as { kesPerUsdt?: string } | null | undefined)?.kesPerUsdt;
    if (quoted) return quoted;
  }
  const rate = await tx.get("settings/exchangeRate");
  if (!rate) throw conflict("No exchange rate is set");
  return rate.kesPerUsdt as string;
}

/** Quote for the confirmation screen: what crediting this record would give. */
export async function quoteRecordCredit(deps: Deps, recordId: string, buyerId: string): Promise<number | null> {
  return deps.store.transaction(async (tx) => {
    const record = await tx.get(`providerTransactions/${recordId}`);
    if (!record) return null;
    return valueKesCents(record.currency as string, record.amount as string, await rateFor(tx, record.transactionId as string, buyerId));
  });
}

/** Reads everything first and returns the writes, so a caller may add its own reads before applying. */
export async function prepareCreditRecord(
  tx: Tx,
  input: { recordId: string; buyerId: string; note: string; adminId: string; at: string; fresh?: Doc },
): Promise<{ value: number; apply(): void }> {
  const record = input.fresh ?? (await tx.get(`providerTransactions/${input.recordId}`));
  if (!record) throw new AppError("NOT_FOUND", "Payment record not found");
  await requireBuyer(tx, input.buyerId);
  if (!input.fresh && (await tx.get(`providerTransactionUses/${input.recordId}`))) throw conflict("This money has already been used");
  const transactionId = record.transactionId as string;
  if (await isClaimed(tx, PAYMENT_TX, transactionId, { caseInsensitive: true })) {
    throw conflict("A payment with this ID is waiting to be checked. Decide it first");
  }
  const value = valueKesCents(record.currency as string, record.amount as string, await rateFor(tx, transactionId, input.buyerId));
  if (value === null || value <= 0) throw new AppError("VALIDATION", "This currency cannot be turned into credit. Refund it directly");
  const entry = await prepareCreditEntry(tx, {
    buyerId: input.buyerId, amountKesCents: value, entryType: "payment_credit", providerRecordId: input.recordId,
    note: input.note, idempotencyKey: `record:${input.recordId}`, createdBy: input.adminId,
    money: { currency: record.currency as string, amount: record.amount as string }, at: input.at,
  });
  return {
    value,
    apply: () => {
      tx.create(`providerTransactionUses/${input.recordId}`, { usedAs: "credit", buyerId: input.buyerId, at: input.at });
      entry.apply();
      writeAudit(tx, {
        actorId: input.adminId, action: "payment.credited", entityType: "providerTransactions", entityId: input.recordId,
        details: { buyerId: input.buyerId, amountKesCents: value }, at: input.at,
      });
    },
  };
}

export async function adminCreditRecord(deps: Deps, input: { adminId: string; recordId: string; buyerId: string; note: string }): Promise<number> {
  const text = note(input.note);
  return deps.store.transaction(async (tx) => {
    const credit = await prepareCreditRecord(tx, { ...input, note: text, at: deps.now().toISOString() });
    credit.apply();
    return credit.value;
  });
}

export type Receipt = { transactionId: string; currency: string; amount: string; receiver: string; paidAt: string };

/** Records money received that is in no record yet, and credits the buyer for it. */
export async function adminRecordReceipt(deps: Deps, input: { adminId: string; buyerId: string; receipt: Receipt; note: string }): Promise<number> {
  const text = note(input.note);
  const { receipt } = input;
  const txid = receipt.transactionId.trim();
  if (!TXID.test(txid)) throw invalid("Enter the transaction ID without spaces");
  const amount = units(receipt.amount);
  const paidAt = Date.parse(receipt.paidAt);
  const receiver = receipt.receiver.trim();
  if (!["KES", "USDT"].includes(receipt.currency) || amount <= 0n || amount > 10_000_000_000_000_000n || Number.isNaN(paidAt)
    || paidAt > deps.now().getTime() + 5 * 60_000 || receiver.length < 3 || receiver.length > 200) {
    throw invalid("Check the payment details");
  }
  const id = recordKey(txid);
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    if (await tx.get(`providerTransactions/${id}`)) throw conflict("This transaction ID is already on record");
    const fresh = {
      provider: "manual", transactionId: txid, currency: receipt.currency, amount: receipt.amount, receiver,
      paidAt: new Date(paidAt).toISOString(), source: "admin_manual", payerName: null, recordedBy: input.adminId, createdAt: at,
    };
    const credit = await prepareCreditRecord(tx, { recordId: id, buyerId: input.buyerId, note: text, adminId: input.adminId, at, fresh });
    tx.create(`providerTransactions/${id}`, fresh);
    credit.apply();
    return credit.value;
  });
}

/** Adds (positive) or removes (negative) credit. The request id makes a double submit harmless. */
export async function adminAdjustCredit(
  deps: Deps, input: { adminId: string; buyerId: string; amountKesCents: number; note: string; requestId: string },
): Promise<void> {
  const text = note(input.note);
  if (!Number.isSafeInteger(input.amountKesCents) || input.amountKesCents === 0 || Math.abs(input.amountKesCents) > 10_000_000) {
    throw invalid("Enter an amount up to KES 100,000");
  }
  const key = `adjust:${input.requestId}`;
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    await requireBuyer(tx, input.buyerId);
    const used = await tx.get(`creditKeys/${keyId(key)}`);
    if (used) {
      const earlier = await tx.get(`creditLedger/${used.entryId as string}`);
      if (earlier?.buyerId === input.buyerId && earlier.amountKesCents === input.amountKesCents) return;
      throw conflict("This form was already used. Reload the page");
    }
    const entry = await prepareCreditEntry(tx, {
      buyerId: input.buyerId, amountKesCents: input.amountKesCents, entryType: "admin_adjustment", note: text,
      idempotencyKey: key, createdBy: input.adminId, at,
    });
    entry.apply();
    writeAudit(tx, {
      actorId: input.adminId, action: "credit.adjusted", entityType: "users", entityId: input.buyerId,
      details: { amountKesCents: input.amountKesCents, note: text }, at,
    });
  });
}

export const REFUND_METHODS = ["mpesa", "binance", "bank", "cash", "other"] as const;

/** Records cash the administrator has already sent back. It sends nothing. */
export async function adminRecordCashRefund(
  deps: Deps,
  input: { adminId: string; buyerId: string; amountKesCents: number; method: string; reference: string; note: string; requestId: string },
): Promise<void> {
  const text = note(input.note);
  const reference = input.reference.trim();
  if (!Number.isSafeInteger(input.amountKesCents) || input.amountKesCents <= 0) throw invalid("Enter the amount refunded");
  if (!(REFUND_METHODS as readonly string[]).includes(input.method)) throw invalid("Choose how the money was sent");
  if (reference.length < 3 || reference.length > 200) throw invalid("Enter the reference of the refund transaction");
  const key = `refund:${input.requestId}`;
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    await requireBuyer(tx, input.buyerId);
    const used = await tx.get(`creditKeys/${keyId(key)}`);
    if (used) {
      const earlier = await tx.get(`creditLedger/${used.entryId as string}`);
      if (earlier?.buyerId === input.buyerId && earlier.amountKesCents === -input.amountKesCents && earlier.externalReference === reference) return;
      throw conflict("This form was already used. Reload the page");
    }
    if (await isClaimed(tx, REFUND_REF, reference, { caseInsensitive: true })) {
      throw conflict("A refund with this reference is already recorded");
    }
    const entry = await prepareCreditEntry(tx, {
      buyerId: input.buyerId, amountKesCents: -input.amountKesCents, entryType: "cash_refund", externalReference: reference,
      note: `${input.method}: ${text}`, idempotencyKey: key, createdBy: input.adminId, at,
    });
    claimUnique(tx, REFUND_REF, reference, { buyerId: input.buyerId }, { caseInsensitive: true });
    entry.apply();
    writeAudit(tx, {
      actorId: input.adminId, action: "credit.cash_refunded", entityType: "users", entityId: input.buyerId,
      details: { amountKesCents: input.amountKesCents, method: input.method, reference }, at,
    });
  });
}

/** Cancels an order and credits the buyer with everything paid into it. */
export async function adminCancelOrder(deps: Deps, input: { adminId: string; orderId: string; reason: string }): Promise<number> {
  const reason = note(input.reason);
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const order = await tx.get(`orders/${input.orderId}`);
    if (!order) throw new AppError("NOT_FOUND", "Order not found");
    if (order.status === "cancelled" || order.status === "completed") throw conflict("This order can no longer be cancelled");
    const payments = await tx.query({ collection: "payments", where: [["orderId", input.orderId], ["status", "pending"]] });
    if (payments.length > 0) throw conflict("Decide the pending payment for this order first");
    const cancel = await prepareCancel(tx, input.orderId, order, reason, at, input.adminId, { releaseActiveAssignment: true });
    cancel.apply();
    writeAudit(tx, {
      actorId: input.adminId, action: "order.cancelled_by_admin", entityType: "orders", entityId: input.orderId,
      details: { reason, creditedKesCents: cancel.credited }, at,
    });
    return cancel.credited;
  });
}
