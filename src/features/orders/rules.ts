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

/** Whether the buyer should be asked to send money now. */
export function isPaymentDue(order: PaymentState, now = Date.now()): boolean {
  return (
    order.status === "awaiting_payment" &&
    !hasLivePayment(order) &&
    !isPastDeadline(order.buyer_deadline_at, now)
  );
}

export const ORDER_VIEWS = { all: "All", open: "Open", past: "Past" } as const;
export type OrderView = keyof typeof ORDER_VIEWS;

export const toOrderView = (value: unknown): OrderView =>
  value === "open" || value === "past" ? value : "all";

export const toPageNumber = (value: unknown): number =>
  typeof value === "string" && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 1;
