import type { StatusPresentation } from "@/components/ui/status-badge";
import type { Database } from "@/lib/supabase/database.types";

export type OrderStatus = Database["public"]["Enums"]["order_status"];

export const ORDER_STATUS: Record<OrderStatus, StatusPresentation> = {
  awaiting_payment: { label: "Awaiting payment", tone: "warning" },
  available: { label: "Waiting for a checker", tone: "info" },
  assigned: { label: "Being checked", tone: "info" },
  delivered: { label: "Delivered", tone: "success" },
  completed: { label: "Completed", tone: "success" },
  cancelled: { label: "Cancelled", tone: "neutral" },
};

/** Mirrors private.order_transition_allowed; a database test keeps them in step. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  awaiting_payment: ["available", "cancelled"],
  available: ["assigned", "cancelled"],
  assigned: ["available", "delivered", "cancelled"],
  delivered: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
};

export const OPEN_ORDER_STATUSES: OrderStatus[] = [
  "awaiting_payment",
  "available",
  "assigned",
  "delivered",
];

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

/** Statuses in which the buyer's deadline is still running. */
export const DEADLINE_RUNNING: readonly OrderStatus[] = [
  "awaiting_payment",
  "available",
  "assigned",
];

/** One line of a buyer's order history. */
export function timelineLabel(status: OrderStatus, isFirst: boolean): string {
  return isFirst && status === "awaiting_payment" ? "Order placed" : ORDER_STATUS[status].label;
}

export const MAX_ACTIVE_JOBS_PER_SELLER = 2;

export function orderReference(orderNumber: number): string {
  return `DC-${orderNumber}`;
}
