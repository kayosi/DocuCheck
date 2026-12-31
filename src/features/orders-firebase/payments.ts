// Payments on the Store: submitting a transaction ID, spending website credit,
// verification against a trusted record, settlement and the administrator's
// decisions. Ports of submit_payment, apply_credit, withdraw_payment,
// private.decide_payment / settle_order, verify_pending_payment,
// record_provider_transaction, admin_confirm_payment, admin_reject_payment and
// admin_dismiss_mismatch.
//
// A payment becomes verified only through prepareDecide, which needs a trusted
// record (a provider's own record, or one the administrator read from the
// receiving account). A screenshot verifies nothing.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { keyId, newId } from "@/lib/store/keys";
import { prepareCreditEntry, writeJournal, type OrderAccounts } from "@/lib/store/ledger";
import { claimUnique, isClaimed, releaseUnique } from "@/lib/store/unique";
import type { Doc, Tx } from "@/lib/store/types";

import { ms, notify, notifyAdmins, prepareCancel, ref, transition, type Deps } from "./engine";
import { evidenceProblemFor } from "./evidence";
import { prepareOpenRequests } from "./payment-requests";

const MINUTE = 60_000;
const HOUR = 3_600_000;
export const TXID = /^[A-Za-z0-9._:-]{4,128}$/;
export const SUBMISSIONS_PER_HOUR = 8;

// ---- exact decimals (amounts are text, never floating point) ---------------
const SCALE = 8;
export function units(text: string): bigint {
  const match = /^(\d{1,20})(?:\.(\d{1,8}))?$/.exec(text.trim());
  if (!match) throw new AppError("VALIDATION", "Check the amount");
  return BigInt(match[1]! + (match[2] ?? "").padEnd(SCALE, "0"));
}
export const sameAmount = (a: string, b: string) => units(a) === units(b);

const recordKey = (transactionId: string) => keyId(`ptx:${transactionId.toLowerCase()}`);
const CLAIM = "payment-tx";

type Charge = {
  priceKesCents: number; kesPerUsdt: string; creditAppliedKesCents: number; receivedKesCents: number;
  settledAt: string | null; voidedAt: string | null; [k: string]: unknown;
};
const chargeOf = (order: Doc): Charge | null => (order.charge as Charge | null) ?? null;

// ---------------------------------------------------------------------------
// Settlement
// ---------------------------------------------------------------------------
export type SettleOutcome = "unchanged" | "unfunded" | "cancelled_late" | "released" | "settled";

/**
 * What an order does once it may be fully funded: released to checkers when it was
 * awaiting payment, otherwise just marked settled. `charge` is the charge as it
 * will be after this transaction (credit applied, cash received).
 */
async function prepareSettle(
  tx: Tx, orderId: string, order: Doc, charge: Charge, paidByPayment: boolean, at: string, now: number,
): Promise<{ outcome: SettleOutcome; apply(): void }> {
  if (charge.settledAt || charge.voidedAt) return { outcome: "unchanged", apply: () => undefined };
  if (!paidByPayment && charge.creditAppliedKesCents < charge.priceKesCents) {
    return { outcome: "unfunded", apply: () => undefined };
  }
  if (order.status === "awaiting_payment" && ms(order.buyerDeadlineAt) <= now) {
    // Too late to be checked: give the money back instead of releasing the file.
    const cancel = await prepareCancel(tx, orderId, { ...order, charge }, "The deadline passed before payment was confirmed", at, null, {
      releaseActiveAssignment: false,
      receivedKesCents: charge.creditAppliedKesCents + charge.receivedKesCents,
    });
    return { outcome: "cancelled_late", apply: cancel.apply };
  }
  const requests = await prepareOpenRequests(tx, {
    orderId, buyerId: order.buyerId as string, outstandingKesCents: 0, kesPerUsdt: charge.kesPerUsdt, at,
  });
  const settled = { ...charge, settledAt: at };
  if (order.status === "awaiting_payment") {
    return {
      outcome: "released",
      apply: () => {
        transition(tx, orderId, order, "available", "Payment confirmed", {
          charge: settled, accessBasis: paidByPayment ? "verified_payment" : "website_credit", accessGrantedAt: at,
        }, at, null);
        requests.apply();
      },
    };
  }
  return {
    outcome: "settled",
    apply: () => {
      tx.update(`orders/${orderId}`, { charge: settled, updatedAt: at });
      requests.apply();
    },
  };
}

// ---------------------------------------------------------------------------
// Deciding a pending payment against a trusted record
// ---------------------------------------------------------------------------
type MoneyRecord = { id: string; currency: string; amount: string; receiver: string; paidAt: string; source: string };

export function differences(payment: Doc, record: MoneyRecord, order: Doc, now: number): string[] {
  const out: string[] = [];
  if (record.currency !== payment.currency) out.push("currency");
  if (!sameAmount(record.amount, payment.expectedAmount as string)) out.push("amount");
  if (record.receiver.trim().toLowerCase() !== (payment.expectedReceiver as string).trim().toLowerCase()) out.push("receiving account");
  const paid = ms(record.paidAt);
  if (Number.isNaN(paid) || paid < ms(order.createdAt) - 5 * MINUTE || paid > now + 5 * MINUTE) out.push("payment time");
  return out;
}

async function prepareDecide(
  tx: Tx,
  input: { paymentId: string; payment: Doc; order: Doc; record: MoneyRecord; isNewRecord: boolean; actorId: string | null; at: string; now: number },
): Promise<{ outcome: string; apply(): void }> {
  const { paymentId, payment, order, record, actorId, at, now } = input;
  const orderId = payment.orderId as string;
  const paymentTx = payment.providerTransactionId as string;
  const used = input.isNewRecord ? null : await tx.get(`providerTransactionUses/${record.id}`);
  const request = payment.requestId ? await tx.get(`paymentRequests/${payment.requestId as string}`) : null;
  const accountsDoc = await tx.get(`orderAccounts/${orderId}`);
  const charge = chargeOf(order);
  if (!charge) throw new AppError("INTERNAL");

  if (used) {
    return {
      outcome: "already_used",
      apply: () => {
        tx.update(`payments/${paymentId}`, { status: "rejected", failureReason: "This transaction has already been used", updatedAt: at });
        releaseUnique(tx, CLAIM, paymentTx, { caseInsensitive: true });
        notify(tx, payment.buyerId as string, "payment.failed", `We could not confirm your payment for ${ref(order.orderNumber)}`,
          "This transaction has already been used.", `payment-failed:${paymentId}`, at);
      },
    };
  }

  const diff = differences(payment, record, order, now);
  if (diff.length > 0) {
    return {
      outcome: "mismatch",
      apply: () => {
        // Only the names of the fields: the buyer can read this, and the record may describe somebody else's money.
        tx.update(`payments/${paymentId}`, {
          status: "mismatch", providerRecordId: record.id, verifiedBy: actorId,
          failureReason: `Does not match what was requested: ${diff.join(", ")}`, updatedAt: at,
        });
        releaseUnique(tx, CLAIM, paymentTx, { caseInsensitive: true });
        notifyAdmins(tx, "payment.mismatch", `A payment for ${ref(order.orderNumber)} does not match`,
          `Differs in: ${diff.join(", ")}.`, `payment-mismatch:${paymentId}`, at);
        notify(tx, payment.buyerId as string, "payment.failed", `We could not confirm your payment for ${ref(order.orderNumber)}`,
          "The payment does not match what was requested. We will review it.", `payment-failed:${paymentId}`, at);
      },
    };
  }

  const value = (request?.settlesKesCents as number | undefined) ?? charge.priceKesCents - charge.creditAppliedKesCents;
  const after: Charge = { ...charge, receivedKesCents: value };
  const settle = await prepareSettle(tx, orderId, order, after, true, at, now);
  const accounts: OrderAccounts = (accountsDoc as unknown as OrderAccounts | null) ?? { balances: {}, hasSale: false };

  return {
    outcome: settle.outcome,
    apply: () => {
      tx.update(`payments/${paymentId}`, {
        status: "verified", providerRecordId: record.id, receivedCurrency: payment.currency,
        receivedAmount: record.amount, receivedBy: payment.expectedReceiver, paidAt: record.paidAt,
        verificationSource: record.source, verifiedAt: at, verifiedBy: actorId, updatedAt: at,
      });
      // The transaction is now spent: it can never fund anything else.
      tx.create(`providerTransactionUses/${record.id}`, { usedAs: "order_payment", buyerId: payment.buyerId, paymentId, at });
      const owed = Math.min(Math.max(accounts.balances.buyer_receivable ?? 0, 0), value);
      writeJournal(tx, {
        event: "payment_received",
        lines: { cash: value, buyer_receivable: -owed, order_funds: -(value - owed) },
        key: `payment:${paymentId}`, sourceId: paymentId, orderId, buyerId: payment.buyerId as string,
        actorId: actorId ?? undefined, money: { currency: payment.currency as string, amount: record.amount }, order: accounts, at,
      });
      settle.apply();
      notify(tx, payment.buyerId as string, "payment.verified", `Payment confirmed for ${ref(order.orderNumber)}`,
        settle.outcome === "cancelled_late"
          ? "The deadline passed before we could confirm it, so the amount was added to your website credit."
          : "Your document is now with our checkers.", `payment-verified:${paymentId}`, at);
    },
  };
}

// ---------------------------------------------------------------------------
// Buyer
// ---------------------------------------------------------------------------
export async function submitPayment(
  deps: Deps, input: { buyerId: string; requestId: string; transactionId: string; evidenceUploadId?: string },
): Promise<"submitted" | "duplicate"> {
  const txid = input.transactionId.trim();
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();
    const request = await tx.get(`paymentRequests/${input.requestId}`);
    if (!request || request.buyerId !== input.buyerId) throw new AppError("NOT_FOUND", "Payment instructions not found");
    if (!TXID.test(txid)) throw new AppError("VALIDATION", "Enter the transaction ID exactly as shown, without spaces");

    const orderId = request.orderId as string;
    const order = (await tx.get(`orders/${orderId}`))!;
    const charge = chargeOf(order);
    if (order.status === "cancelled" || !charge || charge.settledAt || charge.voidedAt) {
      throw new AppError("CONFLICT", "This order is not awaiting a payment");
    }
    const pending = await tx.query({ collection: "payments", where: [["orderId", orderId], ["status", "pending"]], limit: 1 });
    if (pending[0]) {
      if ((pending[0].data.providerTransactionId as string).toLowerCase() === txid.toLowerCase()) return "submitted";
      throw new AppError("CONFLICT", "A payment for this order is already being checked");
    }
    if (request.settlesKesCents !== charge.priceKesCents - charge.creditAppliedKesCents) {
      throw new AppError("CONFLICT", "The amount due has changed. Reload and follow the current instructions");
    }

    // Slows down anyone guessing at other people's transaction ids.
    const recent = await tx.query({ collection: "payments", where: [["buyerId", input.buyerId]], orderBy: ["createdAt", "desc"], limit: SUBMISSIONS_PER_HOUR });
    const attempts = await tx.query({ collection: "auditLogs", where: [["actorId", input.buyerId], ["action", "payment.duplicate_attempt"]], orderBy: ["at", "desc"], limit: SUBMISSIONS_PER_HOUR });
    const inHour = (rows: { data: Doc }[], field: string) => rows.filter((r) => now.getTime() - ms(r.data[field]) < HOUR).length;
    if (inHour(recent, "createdAt") + inHour(attempts, "at") >= SUBMISSIONS_PER_HOUR) {
      throw new AppError("RATE_LIMITED", "Too many payment submissions. Try again in an hour");
    }

    const evidence = input.evidenceUploadId ? await tx.get(`paymentEvidence/${input.evidenceUploadId}`) : null;
    if (input.evidenceUploadId && evidenceProblemFor(evidence, input.buyerId, orderId, now.getTime())) {
      throw new AppError("CONFLICT", "Attach the screenshot again");
    }
    const taken = (await isClaimed(tx, CLAIM, txid, { caseInsensitive: true })) || (await tx.get(`providerTransactionUses/${recordKey(txid)}`)) !== null;
    if (taken) {
      writeAudit(tx, { actorId: input.buyerId, action: "payment.duplicate_attempt", entityType: "orders", entityId: orderId, details: { transactionId: txid }, at });
      return "duplicate";
    }

    const paymentId = newId();
    claimUnique(tx, CLAIM, txid, { paymentId }, { caseInsensitive: true });
    tx.create(`payments/${paymentId}`, {
      orderId, buyerId: input.buyerId, provider: request.provider, providerTransactionId: txid, status: "pending",
      currency: request.currency, expectedAmount: request.amount, expectedReceiver: request.receiver, requestId: input.requestId,
      receivedCurrency: null, receivedAmount: null, receivedBy: null, paidAt: null, verificationSource: null,
      verifiedAt: null, verifiedBy: null, failureReason: null, providerRecordId: null, createdAt: at, updatedAt: at,
      evidenceStoragePath: evidence ? (evidence.storagePath as string) : null,
    });
    if (input.evidenceUploadId) tx.update(`paymentEvidence/${input.evidenceUploadId}`, { status: "used", paymentId });
    notifyAdmins(tx, "payment.submitted", `A payment is waiting to be checked for ${ref(order.orderNumber)}`,
      "Check it against the receiving account.", `payment-submitted:${paymentId}`, at);
    return "submitted";
  });
}

/** For a mistyped transaction id. */
export async function withdrawPayment(deps: Deps, buyerId: string, paymentId: string): Promise<void> {
  await deps.store.transaction(async (tx) => {
    const payment = await tx.get(`payments/${paymentId}`);
    if (!payment || payment.buyerId !== buyerId) throw new AppError("NOT_FOUND", "Payment not found");
    if (payment.status !== "pending") throw new AppError("CONFLICT", "This payment has already been checked");
    tx.update(`payments/${paymentId}`, { status: "rejected", failureReason: "Withdrawn by you", updatedAt: deps.now().toISOString() });
    releaseUnique(tx, CLAIM, payment.providerTransactionId as string, { caseInsensitive: true });
  });
}

/** Spends as much website credit as the order still needs, exactly as shown to the buyer. */
export async function applyCredit(
  deps: Deps, input: { buyerId: string; orderId: string; amountKesCents: number },
): Promise<"released" | "settled" | "applied"> {
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();
    const order = await tx.get(`orders/${input.orderId}`);
    if (!order || order.buyerId !== input.buyerId) throw new AppError("NOT_FOUND", "Order not found");
    const charge = chargeOf(order);
    if (order.status === "cancelled" || !charge || charge.settledAt || charge.voidedAt) {
      throw new AppError("CONFLICT", "This order is not awaiting a payment");
    }
    if (order.status === "awaiting_payment" && ms(order.buyerDeadlineAt) <= now.getTime()) {
      throw new AppError("CONFLICT", "The deadline for this order has passed");
    }
    const pending = await tx.query({ collection: "payments", where: [["orderId", input.orderId], ["status", "pending"]], limit: 1 });
    if (pending.length > 0) throw new AppError("CONFLICT", "A payment for this order is being checked. Wait for the result");

    const balance = ((await tx.get(`creditBalances/${input.buyerId}`))?.balanceKesCents as number | undefined) ?? 0;
    const spend = Math.min(balance, charge.priceKesCents - charge.creditAppliedKesCents);
    if (spend <= 0) throw new AppError("CONFLICT", "You have no website credit to use");
    if (spend !== input.amountKesCents) throw new AppError("CONFLICT", "The amount has changed. Check it and confirm again");

    const applied = charge.creditAppliedKesCents + spend;
    const entry = await prepareCreditEntry(tx, {
      buyerId: input.buyerId, amountKesCents: -spend, entryType: "order_spend", orderId: input.orderId,
      idempotencyKey: `spend:${input.orderId}:${applied}`, at,
    });
    const after: Charge = { ...charge, creditAppliedKesCents: applied };
    const settle = await prepareSettle(tx, input.orderId, order, after, false, at, now.getTime());
    const requests = settle.outcome === "unfunded"
      ? await prepareOpenRequests(tx, { orderId: input.orderId, buyerId: input.buyerId, outstandingKesCents: charge.priceKesCents - applied, kesPerUsdt: charge.kesPerUsdt, at })
      : null;

    entry.apply();
    if (settle.outcome === "unfunded") {
      tx.update(`orders/${input.orderId}`, { charge: after, updatedAt: at });
      requests!.apply();
      return "applied";
    }
    settle.apply();
    return settle.outcome === "released" ? "released" : "settled";
  });
}

// ---------------------------------------------------------------------------
// Trusted records and automatic verification
// ---------------------------------------------------------------------------
export type RecordInput = {
  provider: "binance_pay"; transactionId: string; currency: string; amount: string; receiver: string; paidAt: string; payerName?: string;
};

/** Saves a record fetched from a provider's own API. The first record for an id stands. */
export async function recordProviderTransaction(deps: Deps, input: RecordInput): Promise<string> {
  if (input.provider !== "binance_pay") throw new AppError("VALIDATION", "Unknown payment provider");
  if (!TXID.test(input.transactionId)) throw new AppError("VALIDATION", "Invalid transaction id");
  if (units(input.amount) <= 0n) throw new AppError("VALIDATION", "Check the amount");
  const id = recordKey(input.transactionId);
  await deps.store.transaction(async (tx) => {
    if (await tx.get(`providerTransactions/${id}`)) return;
    tx.create(`providerTransactions/${id}`, {
      provider: input.provider, transactionId: input.transactionId, currency: input.currency, amount: input.amount,
      receiver: input.receiver, paidAt: input.paidAt, source: "provider_record", payerName: input.payerName?.slice(0, 200) ?? null,
      recordedBy: null, createdAt: deps.now().toISOString(),
    });
  });
  return id;
}

/** Automatic verification: only a provider's own record may be used. */
export async function verifyPendingPayment(deps: Deps, paymentId: string): Promise<string> {
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const payment = await tx.get(`payments/${paymentId}`);
    if (!payment) throw new AppError("NOT_FOUND", "Payment not found");
    if (payment.status !== "pending") return "unchanged";
    const id = recordKey(payment.providerTransactionId as string);
    const rec = await tx.get(`providerTransactions/${id}`);
    if (!rec || rec.source !== "provider_record" || rec.provider !== payment.provider) return "not_found";
    const order = (await tx.get(`orders/${payment.orderId as string}`))!;
    const decision = await prepareDecide(tx, {
      paymentId, payment, order, isNewRecord: false, actorId: null, at: now.toISOString(), now: now.getTime(),
      record: { id, currency: rec.currency as string, amount: rec.amount as string, receiver: rec.receiver as string, paidAt: rec.paidAt as string, source: rec.source as string },
    });
    decision.apply();
    return decision.outcome;
  });
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------
export type ManualDetails = { currency: string; amount: string; receiver: string; paidAt: string };

/**
 * Confirms a pending payment against the provider's record, or against what the
 * administrator reads in the receiving account. A difference never unlocks the
 * order unless the administrator states the details are exact (recordMismatch),
 * and then it is only saved as a mismatch.
 */
export async function adminConfirmPayment(
  deps: Deps, input: { adminId: string; paymentId: string; details?: ManualDetails; recordMismatch?: boolean },
): Promise<string> {
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();
    const payment = await tx.get(`payments/${input.paymentId}`);
    if (!payment) throw new AppError("NOT_FOUND", "Payment not found");
    if (payment.status !== "pending") throw new AppError("CONFLICT", "This payment has already been decided");
    const order = (await tx.get(`orders/${payment.orderId as string}`))!;
    const id = recordKey(payment.providerTransactionId as string);
    const existing = await tx.get(`providerTransactions/${id}`);
    const entered = input.details;

    let record: MoneyRecord;
    let isNew = false;
    if (existing) {
      if (await tx.get(`providerTransactionUses/${id}`)) {
        throw new AppError("CONFLICT", "This transaction has already been used. Reject the payment");
      }
      if (entered && (entered.currency !== existing.currency || !sameAmount(entered.amount, existing.amount as string)
        || entered.receiver.trim().toLowerCase() !== (existing.receiver as string).toLowerCase())) {
        throw new AppError("CONFLICT", "A payment record with this ID already exists with different details. Review that record");
      }
      record = { id, currency: existing.currency as string, amount: existing.amount as string, receiver: existing.receiver as string, paidAt: existing.paidAt as string, source: existing.source as string };
    } else {
      if (!entered || !entered.currency || !entered.amount || !entered.paidAt || entered.receiver.trim().length < 3 || entered.receiver.trim().length > 200) {
        throw new AppError("VALIDATION", "Enter the amount, receiving account and time from your own account");
      }
      const amount = units(entered.amount);
      if (amount <= 0n || amount > units("100000000")) throw new AppError("VALIDATION", "Check the amount");
      if (ms(entered.paidAt) > now.getTime() + 5 * MINUTE) throw new AppError("VALIDATION", "The payment time is in the future");
      record = { id, currency: entered.currency, amount: entered.amount, receiver: entered.receiver.trim(), paidAt: entered.paidAt, source: "admin_manual" };
      isNew = true;
    }

    const diff = differences(payment, record, order, now.getTime());
    if (diff.length > 0 && !input.recordMismatch) {
      throw new AppError("VALIDATION", `Not confirmed. These differ from what was requested: ${diff.join(", ")}`);
    }
    const decision = await prepareDecide(tx, { paymentId: input.paymentId, payment, order, record, isNewRecord: isNew, actorId: input.adminId, at, now: now.getTime() });
    if (isNew) {
      tx.create(`providerTransactions/${id}`, {
        provider: "manual", transactionId: payment.providerTransactionId, currency: record.currency, amount: record.amount,
        receiver: record.receiver, paidAt: record.paidAt, source: "admin_manual", payerName: null, recordedBy: input.adminId, createdAt: at,
      });
    }
    decision.apply();
    writeAudit(tx, { actorId: input.adminId, action: "payment.reviewed", entityType: "payments", entityId: input.paymentId, details: { outcome: decision.outcome, recordId: id, source: record.source }, at });
    return decision.outcome;
  });
}

/** The reason is shown to the buyer. */
export async function adminRejectPayment(deps: Deps, input: { adminId: string; paymentId: string; reason: string }): Promise<void> {
  const reason = input.reason.trim();
  if (reason.length < 5) throw new AppError("VALIDATION", "Write a reason of at least 5 characters");
  if (reason.length > 500) throw new AppError("VALIDATION", "Use 500 characters or fewer");
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const payment = await tx.get(`payments/${input.paymentId}`);
    if (!payment) throw new AppError("NOT_FOUND", "Payment not found");
    if (payment.status !== "pending") throw new AppError("CONFLICT", "This payment has already been decided");
    const order = (await tx.get(`orders/${payment.orderId as string}`))!;
    tx.update(`payments/${input.paymentId}`, { status: "rejected", failureReason: reason, verifiedBy: input.adminId, updatedAt: at });
    releaseUnique(tx, CLAIM, payment.providerTransactionId as string, { caseInsensitive: true });
    notify(tx, payment.buyerId as string, "payment.failed", `We could not confirm your payment for ${ref(order.orderNumber)}`, reason, `payment-failed:${input.paymentId}`, at);
    writeAudit(tx, { actorId: input.adminId, action: "payment.rejected", entityType: "payments", entityId: input.paymentId, details: { reason }, at });
  });
}

/** Closes a mismatched payment for which no money will be credited. */
export async function adminDismissMismatch(deps: Deps, input: { adminId: string; paymentId: string; note: string }): Promise<void> {
  const note = input.note.trim();
  if (note.length < 5) throw new AppError("VALIDATION", "Write a note of at least 5 characters");
  if (note.length > 1000) throw new AppError("VALIDATION", "Use 1000 characters or fewer");
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const payment = await tx.get(`payments/${input.paymentId}`);
    if (!payment || payment.status !== "mismatch") throw new AppError("CONFLICT", "Only a mismatched payment can be closed");
    if (await tx.get(`paymentReviews/${input.paymentId}`)) throw new AppError("CONFLICT", "This mismatch is already closed");
    tx.create(`paymentReviews/${input.paymentId}`, { note, reviewedBy: input.adminId, createdAt: at });
    writeAudit(tx, { actorId: input.adminId, action: "payment.mismatch_closed", entityType: "payments", entityId: input.paymentId, details: { note }, at });
  });
}
