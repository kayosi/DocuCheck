import type { StatusPresentation } from "@/components/ui/status-badge";
import type { OrderStatus } from "@/features/orders/status";
import type { Database } from "@/lib/supabase/database.types";

// The database functions enforce these rules; this file mirrors them for display.
// A database test keeps the numbers in step.
export const MIN_DELIVERY_MINUTES = 5;
export const HANDOVER_MINUTES = 5;
export const MISSED_DEADLINE_LIMIT = 3;

const CHOICES = [5, 10, 15, 30, 45, 60, 90, 120, 180, 240, 360, 720, 1440, 2880, 4320, 10080];

/** The most minutes a checker can still promise on a job. */
export function longestDelivery(buyerDeadline: string, now = Date.now()): number {
  const minutes = Math.floor((new Date(buyerDeadline).getTime() - now) / 60_000);
  return Math.min(minutes - HANDOVER_MINUTES, CHOICES.at(-1)!);
}

/**
 * Delivery times to offer. A minute is kept in hand so that a choice is still
 * valid by the time it is confirmed.
 */
export function deliveryChoices(longest: number, usual: number | null): number[] {
  const safe = longest - 1;
  if (safe < MIN_DELIVERY_MINUTES) {
    return longest >= MIN_DELIVERY_MINUTES ? [MIN_DELIVERY_MINUTES] : [];
  }
  const wanted = usual === null ? CHOICES : [...CHOICES, usual];
  const fitting = [...new Set(wanted)]
    .filter((minutes) => minutes >= MIN_DELIVERY_MINUTES && minutes <= safe)
    .sort((a, b) => a - b);
  return fitting.length > 0 ? fitting : [safe];
}

/** The checker's usual time, or the closest shorter choice. */
export function defaultChoice(choices: number[], usual: number | null): number | undefined {
  return choices.filter((minutes) => usual !== null && minutes <= usual).at(-1) ?? choices[0];
}

export type BookingBlocker =
  | "suspended"
  | "booking_closed"
  | "no_delivery_time"
  | "no_rate"
  | "job_limit";

export const BOOKING_BLOCKERS: Record<BookingBlocker, { title: string; detail: string }> = {
  suspended: {
    title: "Your checker account is suspended",
    detail: "You cannot book jobs. Contact the administrator.",
  },
  booking_closed: {
    title: "Booking is paused",
    detail: "The administrator has not opened booking. Check back later.",
  },
  no_delivery_time: {
    title: "Set your delivery time",
    detail: "Choose how long you usually take, then open files will appear here.",
  },
  no_rate: {
    title: "You need an approved rate",
    detail: "Propose a rate for a check type. Jobs appear once it is approved.",
  },
  job_limit: {
    title: "You have two active jobs",
    detail: "That is the most you can hold at once. More files appear when one is finished.",
  },
};

export const toBlocker = (value: string | null): BookingBlocker | null =>
  value === null ? null : value in BOOKING_BLOCKERS ? (value as BookingBlocker) : "suspended";

type ReleaseReason = Database["public"]["Enums"]["release_reason"];

export type JobState =
  | "active"
  | "late"
  | "delivered"
  | "completed"
  | "cancelled"
  | "missed"
  | "released"
  | "submitted";

export const JOB_STATE: Record<JobState, StatusPresentation> = {
  active: { label: "In progress", tone: "info" },
  submitted: { label: "Waiting for security check", tone: "warning" },
  late: { label: "Upload time passed", tone: "danger" },
  delivered: { label: "Delivered", tone: "success" },
  completed: { label: "Completed", tone: "success" },
  cancelled: { label: "Order cancelled", tone: "neutral" },
  missed: { label: "Missed deadline", tone: "danger" },
  released: { label: "Taken back", tone: "neutral" },
};

export function jobState(
  job: {
    release_reason: ReleaseReason | null;
    order_status: OrderStatus | null;
    upload_due_at: string;
    reports_submitted_at?: string | null;
  },
  now = Date.now(),
): JobState {
  if (job.release_reason) {
    if (job.release_reason === "missed_deadline") return "missed";
    return job.release_reason === "order_cancelled" ? "cancelled" : "released";
  }
  if (job.order_status === "delivered") return "delivered";
  if (job.order_status === "completed") return "completed";
  if (job.order_status !== "assigned") return "cancelled";
  // Handed in on time: waiting for the files to pass scanning, not late.
  if (job.reports_submitted_at) return "submitted";
  return new Date(job.upload_due_at).getTime() <= now ? "late" : "active";
}

export const RELEASE_REASON_LABELS: Record<ReleaseReason, string> = {
  missed_deadline: "Missed the upload deadline",
  seller_withdrew: "Checker withdrew",
  order_cancelled: "Order cancelled",
  admin_action: "Released by the administrator",
  seller_suspended: "Checker suspended",
};

/** An open order with less than this long left, and no checker, is urgent. */
export const URGENT_MINUTES = 30;

export type QueueRow = {
  status: OrderStatus;
  buyer_deadline_at: string;
  upload_due_at: string | null;
  document_scan: string;
  payment_pending: boolean;
  free_checkers: number | null;
};

/** Why an open order needs the administrator's attention, most urgent first. */
export function attentionReasons(order: QueueRow, now = Date.now()): string[] {
  const left = (new Date(order.buyer_deadline_at).getTime() - now) / 60_000;
  const released = order.status === "available" || order.status === "assigned";
  const reasons: string[] = [];

  if (released && order.document_scan === "infected") {
    reasons.push("The file failed the security scan");
  }
  if (order.payment_pending) {
    reasons.push(
      left <= 0
        ? "Deadline passed: decide the pending payment"
        : "A payment is waiting to be confirmed",
    );
  }
  if (order.status === "assigned" && order.upload_due_at) {
    if (new Date(order.upload_due_at).getTime() <= now) {
      reasons.push("Upload time passed, not yet processed");
    }
  }
  if (order.status === "available") {
    if (left <= 0) {
      if (!order.payment_pending) reasons.push("Deadline passed, not yet processed");
    } else if (order.document_scan !== "clean") {
      if (order.document_scan !== "infected") reasons.push("The file needs a security scan");
    } else if (left < MIN_DELIVERY_MINUTES + HANDOVER_MINUTES) {
      reasons.push("Too little time left to book");
    } else if (order.free_checkers === 0) {
      reasons.push("No checker can take it now");
    } else if (left < URGENT_MINUTES) {
      reasons.push(`Under ${URGENT_MINUTES} minutes left and not booked`);
    }
  }
  return reasons;
}

export const QUEUE_VIEWS = {
  attention: "Needs attention",
  waiting: "Waiting for a checker",
  working: "Being checked",
  unpaid: "Unpaid",
  all: "All recent",
} as const;
export type QueueView = keyof typeof QUEUE_VIEWS;

export const toQueueView = (value: unknown): QueueView =>
  typeof value === "string" && Object.hasOwn(QUEUE_VIEWS, value)
    ? (value as QueueView)
    : "attention";

export function inView(order: QueueRow, view: Exclude<QueueView, "all">, now = Date.now()) {
  if (view === "attention") return attentionReasons(order, now).length > 0;
  if (view === "waiting") return order.status === "available";
  if (view === "working") return order.status === "assigned";
  return order.status === "awaiting_payment";
}

/** The deadline job should run about once a minute. */
export const SCHEDULER_STALE_MINUTES = 5;

export const isSchedulerStale = (ranAt: string | null, now = Date.now()) =>
  ranAt === null || now - new Date(ranAt).getTime() > SCHEDULER_STALE_MINUTES * 60_000;
