import { AppError } from "@/lib/errors";

import { keyId, newId } from "./keys";
import type { Doc, Store, Tx } from "./types";

// Website credit and the double-entry journal, ported from PostgreSQL.
//
// What the database used to guarantee, and how it is guaranteed here:
//   - an entry can be posted once        -> idempotency marker created in the transaction
//   - the journal balances                -> lines are checked to sum to zero before writing
//   - a buyer's balance matches entries   -> balance document updated in the same transaction
//   - entries are never edited or removed -> only create() is used; clients have no access
//   - credit never goes below zero        -> checked against the balance document

export const LEDGER_ACCOUNTS = [
  "cash",
  "order_funds",
  "buyer_receivable",
  "buyer_credit",
  "seller_payable",
  "sales",
  "seller_cost",
  "credit_adjustments",
] as const;
export type LedgerAccount = (typeof LEDGER_ACCOUNTS)[number];

export const LEDGER_EVENTS = [
  "payment_received",
  "credit_spent",
  "money_credited",
  "cancellation_credit",
  "credit_adjusted",
  "cash_refunded",
  "sale",
  "seller_earning",
  "seller_earning_reversed",
  "seller_payout",
  "debt_cancelled",
  "subscription_sale",
] as const;
export type LedgerEvent = (typeof LEDGER_EVENTS)[number];

export const CREDIT_ENTRY_TYPES = [
  "cancellation_credit",
  "order_spend",
  "admin_adjustment",
  "cash_refund",
  "payment_credit",
  "subscription_spend",
] as const;
export type CreditEntryType = (typeof CREDIT_ENTRY_TYPES)[number];

export type CreditEntryInput = {
  buyerId: string;
  /** Positive adds credit, negative spends it. Whole KES cents. */
  amountKesCents: number;
  entryType: CreditEntryType;
  orderId?: string;
  externalReference?: string;
  note?: string;
  idempotencyKey: string;
  createdBy?: string;
  providerRecordId?: string;
  /** What actually moved when it was not KES. */
  money?: { currency: string; amount: string };
  at: string;
};

const bad = (message: string) => new AppError("VALIDATION", message);

/** The rules the PostgreSQL check constraint enforced. */
export function validateCreditEntry(input: CreditEntryInput): void {
  const { amountKesCents: amount, entryType: type } = input;
  if (!Number.isSafeInteger(amount) || amount === 0) throw bad("The amount must be a whole, non-zero number of cents.");
  if (input.idempotencyKey.length < 8 || input.idempotencyKey.length > 200) throw bad("The request key is not valid.");
  if (input.note !== undefined && input.note.length > 500) throw bad("Use 500 characters or fewer.");
  if (input.externalReference !== undefined && (input.externalReference.length < 3 || input.externalReference.length > 200)) {
    throw bad("The reference must be 3 to 200 characters.");
  }
  const ok = (() => {
    switch (type) {
      case "cancellation_credit":
        return amount > 0 && !!input.orderId;
      case "order_spend":
        return amount < 0 && !!input.orderId;
      case "cash_refund":
        return amount < 0 && !!input.externalReference && !!input.createdBy;
      case "admin_adjustment":
        return !!input.note && !!input.createdBy;
      case "payment_credit":
        return amount > 0 && !!input.providerRecordId && !!input.note && !!input.createdBy;
      case "subscription_spend":
        return amount < 0 && !input.orderId && !!input.createdBy;
      default:
        return false;
    }
  })();
  if (!ok) throw bad("This credit entry is not valid for its type.");
}

/** What is held for one order, kept beside the journal so it is read in a transaction. */
export type OrderAccounts = { balances: Partial<Record<LedgerAccount, number>>; hasSale: boolean };
const EMPTY_ORDER: OrderAccounts = { balances: {}, hasSale: false };

export function lineSum(lines: Partial<Record<LedgerAccount, number>>): number {
  return Object.values(lines).reduce<number>((total, value) => total + (value ?? 0), 0);
}

/** The journal lines for a credit entry, as post_credit_entry produced them. */
export function journalFor(
  input: CreditEntryInput,
  order: OrderAccounts,
): { event: LedgerEvent; lines: Partial<Record<LedgerAccount, number>> } {
  const amount = input.amountKesCents;
  switch (input.entryType) {
    case "order_spend": {
      const spend = -amount;
      const owed = Math.min(Math.max(order.balances.buyer_receivable ?? 0, 0), spend);
      return {
        event: "credit_spent",
        lines: { buyer_credit: spend, buyer_receivable: -owed, order_funds: -(spend - owed) },
      };
    }
    case "cancellation_credit": {
      const held = Math.max(-(order.balances.order_funds ?? 0), 0);
      const fromFunds = Math.min(held, amount);
      return {
        event: "cancellation_credit",
        lines: {
          order_funds: fromFunds,
          [order.hasSale ? "sales" : "credit_adjustments"]: amount - fromFunds,
          buyer_credit: -amount,
        },
      };
    }
    case "payment_credit":
      return { event: "money_credited", lines: { cash: amount, buyer_credit: -amount } };
    case "admin_adjustment":
      return { event: "credit_adjusted", lines: { credit_adjustments: amount, buyer_credit: -amount } };
    case "cash_refund":
      return { event: "cash_refunded", lines: { buyer_credit: -amount, cash: amount } };
    case "subscription_spend":
      return { event: "subscription_sale", lines: { buyer_credit: -amount, sales: amount } };
  }
}

export type PreparedCreditEntry = {
  /** True when this key was already posted. apply() then does nothing. */
  replay: boolean;
  balanceAfterKesCents: number;
  apply(): void;
};

/**
 * Reads what is needed, validates, and returns the writes. Call it with the other
 * prepare* helpers first, then apply them all. Posting the same idempotency key
 * twice returns the first result instead of posting again.
 */
export async function prepareCreditEntry(tx: Tx, input: CreditEntryInput): Promise<PreparedCreditEntry> {
  validateCreditEntry(input);
  const keyAt = `creditKeys/${keyId(input.idempotencyKey)}`;
  const balanceAt = `creditBalances/${input.buyerId}`;

  const existing = await tx.get(keyAt);
  const balanceDoc = await tx.get(balanceAt);
  const orderDoc = input.orderId ? await tx.get(`orderAccounts/${input.orderId}`) : null;
  const once =
    input.entryType === "cancellation_credit" ? await tx.get(`creditCancellations/${input.orderId}`) : null;

  const balance = (balanceDoc?.balanceKesCents as number | undefined) ?? 0;
  if (existing) {
    return { replay: true, balanceAfterKesCents: existing.balanceAfterKesCents as number, apply: () => undefined };
  }
  if (once) throw new AppError("CONFLICT", "This order has already been credited.");
  const after = balance + input.amountKesCents;
  if (after < 0) throw new AppError("CONFLICT", "There is not enough website credit.");

  const order = (orderDoc as OrderAccounts | null) ?? EMPTY_ORDER;
  const { event, lines } = journalFor(input, order);

  return {
    replay: false,
    balanceAfterKesCents: after,
    apply: () => {
      const entryId = newId();
      tx.create(`creditLedger/${entryId}`, {
        buyerId: input.buyerId,
        amountKesCents: input.amountKesCents,
        entryType: input.entryType,
        orderId: input.orderId ?? null,
        externalReference: input.externalReference ?? null,
        note: input.note ?? null,
        providerRecordId: input.providerRecordId ?? null,
        createdBy: input.createdBy ?? null,
        balanceAfterKesCents: after,
        at: input.at,
      });
      tx.create(keyAt, { entryId, balanceAfterKesCents: after, at: input.at });
      tx.set(balanceAt, { balanceKesCents: after, updatedAt: input.at });
      if (input.entryType === "cancellation_credit") {
        tx.create(`creditCancellations/${input.orderId}`, { entryId, at: input.at });
      }
      writeJournal(tx, {
        event,
        lines,
        key: `credit:${entryId}`,
        sourceId: entryId,
        orderId: input.orderId,
        buyerId: input.buyerId,
        actorId: input.createdBy,
        money: input.money,
        order,
        at: input.at,
      });
    },
  };
}

export type JournalInput = {
  event: LedgerEvent;
  lines: Partial<Record<LedgerAccount, number>>;
  key: string;
  sourceId: string;
  orderId?: string;
  buyerId?: string;
  sellerId?: string;
  actorId?: string;
  money?: { currency: string; amount: string };
  /** The order's accounts as read earlier in this transaction. */
  order?: OrderAccounts;
  at: string;
};

/**
 * Writes one balanced journal entry and its lines. Zero lines are dropped, and an
 * entry with nothing left is skipped, as post_entry did. Lines are integers that
 * sum to exactly zero: debits positive, credits negative.
 */
export function writeJournal(tx: Tx, input: JournalInput): string | null {
  const lines = Object.entries(input.lines).filter(([, value]) => value !== 0 && value !== undefined) as [
    LedgerAccount,
    number,
  ][];
  if (lines.length === 0) return null;
  for (const [account, value] of lines) {
    if (!LEDGER_ACCOUNTS.includes(account)) throw new AppError("INTERNAL");
    if (!Number.isSafeInteger(value)) throw new AppError("INTERNAL");
  }
  if (lineSum(input.lines) !== 0) throw new AppError("INTERNAL", "The ledger entry does not balance.");

  const journalId = newId();
  tx.create(`journal/${journalId}`, {
    event: input.event,
    key: input.key,
    sourceId: input.sourceId,
    orderId: input.orderId ?? null,
    buyerId: input.buyerId ?? null,
    sellerId: input.sellerId ?? null,
    actorId: input.actorId ?? null,
    currency: input.money?.currency ?? null,
    currencyAmount: input.money?.amount ?? null,
    at: input.at,
  });
  lines.forEach(([account, amountKesCents], index) => {
    tx.create(`journalLines/${journalId}_${index}`, {
      journalId,
      account,
      amountKesCents,
      event: input.event,
      orderId: input.orderId ?? null,
      at: input.at,
    });
  });
  if (input.orderId) {
    const order = input.order ?? EMPTY_ORDER;
    const balances = { ...order.balances };
    for (const [account, value] of lines) balances[account] = (balances[account] ?? 0) + value;
    const next: OrderAccounts = { balances, hasSale: order.hasSale || input.event === "sale" };
    tx.set(`orderAccounts/${input.orderId}`, next as unknown as Doc);
  }
  return journalId;
}

/** Checks the whole journal: it must sum to zero, in total and per entry. */
export async function ledgerCheck(store: Store): Promise<{ ok: boolean; totalKesCents: number; unbalanced: string[] }> {
  const totalKesCents = await store.sum({ collection: "journalLines" }, "amountKesCents");
  const lines = await store.query({ collection: "journalLines" });
  const perJournal = new Map<string, number>();
  for (const { data } of lines) {
    const id = data.journalId as string;
    perJournal.set(id, (perJournal.get(id) ?? 0) + (data.amountKesCents as number));
  }
  const unbalanced = [...perJournal].filter(([, sum]) => sum !== 0).map(([id]) => id);
  return { ok: totalKesCents === 0 && unbalanced.length === 0, totalKesCents, unbalanced };
}
