import type { Database } from "@/lib/supabase/database.types";

export type LedgerAccount = Database["public"]["Enums"]["ledger_account"];
export type LedgerEvent = Database["public"]["Enums"]["ledger_event"];

export const ACCOUNT_LABELS: Record<LedgerAccount, string> = {
  cash: "Cash",
  order_funds: "Held for open orders",
  buyer_receivable: "Owed by buyers",
  buyer_credit: "Website credit owed",
  seller_payable: "Owed to checkers",
  sales: "Sales",
  seller_cost: "Checker earnings",
  credit_adjustments: "Credit adjustments",
};

export const EVENT_LABELS: Record<LedgerEvent, string> = {
  payment_received: "Payment received",
  credit_spent: "Credit used on an order",
  money_credited: "Money turned into credit",
  cancellation_credit: "Cancelled order credited",
  credit_adjusted: "Credit adjusted",
  cash_refunded: "Cash refunded",
  sale: "Order delivered",
  seller_earning: "Checker earned",
  seller_earning_reversed: "Earning reversed",
  seller_payout: "Checker paid",
  debt_cancelled: "Unpaid amount cancelled",
  subscription_sale: "Subscription sold",
};

type Balances = Partial<Record<LedgerAccount, number>>;

/**
 * Turns signed account balances (debits positive) into the amounts people read,
 * each positive in its ordinary direction.
 */
export function summariseBooks(balances: Balances) {
  const debit = (account: LedgerAccount) => balances[account] ?? 0;
  // "0 -" rather than "-", which would produce a negative zero.
  const credit = (account: LedgerAccount) => 0 - (balances[account] ?? 0);
  const sales = credit("sales");
  const sellerCost = debit("seller_cost");
  const adjustments = debit("credit_adjustments");
  return {
    cash: debit("cash"),
    heldForOrders: credit("order_funds"),
    owedByBuyers: debit("buyer_receivable"),
    creditOwed: credit("buyer_credit"),
    owedToSellers: credit("seller_payable"),
    sales,
    sellerCost,
    adjustments,
    margin: sales - sellerCost - adjustments,
  };
}

export const LEDGER_CHECK_LABELS: Record<string, string> = {
  entries_balance: "Every journal entry balances",
  verified_payments_posted: "Every confirmed payment is in the journal",
  credit_entries_posted: "Every credit entry is in the journal",
  credit_balance_matches: "Credit owed matches buyers' balances",
  seller_balance_matches: "Amount owed to checkers matches earnings less payouts",
};
