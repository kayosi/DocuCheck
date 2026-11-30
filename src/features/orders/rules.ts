import type { Database } from "@/lib/supabase/database.types";

import type { OrderStatus } from "./status";

type PaymentStatus = Database["public"]["Enums"]["payment_status"];

export const EVIDENCE_NOTE_MAX = 500;

export type PaymentState = {
  status: OrderStatus;
  buyer_deadline_at: string;
  payments: { status: PaymentStatus }[];
};

/** A payment that has been recorded and not rejected. */
export const hasLivePayment = (order: Pick<PaymentState, "payments">) =>
  order.payments.some((p) => p.status === "pending" || p.status === "verified");

/**
 * Whether to offer cancellation. The database function cancel_order makes the
 * same decision and is the one that counts.
 */
export function canBuyerCancel(order: Pick<PaymentState, "status" | "payments">): boolean {
  return order.status === "awaiting_payment" && !hasLivePayment(order);
}

export const isPastDeadline = (deadline: string, now = Date.now()) =>
  new Date(deadline).getTime() <= now;

/** What an order still owes, in KES cents. Nothing once settled or cancelled. */
export function owedCents(order: {
  status: OrderStatus;
  order_charges: {
    price_kes_cents: number;
    credit_applied_kes_cents: number;
    settled_at: string | null;
    voided_at: string | null;
  } | null;
}): number {
  const charge = order.order_charges;
  if (!charge || order.status === "cancelled" || charge.settled_at || charge.voided_at) {
    return 0;
  }
  return charge.price_kes_cents - charge.credit_applied_kes_cents;
}

export const ORDER_VIEWS = { all: "All", open: "Open", past: "Past" } as const;
export type OrderView = keyof typeof ORDER_VIEWS;

export const toOrderView = (value: unknown): OrderView =>
  value === "open" || value === "past" ? value : "all";

export const toPageNumber = (value: unknown): number =>
  typeof value === "string" && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 1;
