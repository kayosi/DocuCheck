import { describe, expect, it } from "vitest";

import {
  attentionReasons,
  BOOKING_BLOCKERS,
  defaultChoice,
  deliveryChoices,
  inView,
  isSchedulerStale,
  jobState,
  longestDelivery,
  toBlocker,
  toQueueView,
  type QueueRow,
} from "@/features/booking/rules";
import { requiredReportLabels } from "@/features/catalog/reports";

const NOW = Date.parse("2026-12-01T09:00:00Z");
const inMinutes = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

describe("delivery times offered to a checker", () => {
  it("leave the handover time before the buyer's deadline", () => {
    expect(longestDelivery(inMinutes(60), NOW)).toBe(55);
    expect(longestDelivery(inMinutes(100_000), NOW)).toBe(10080);
  });

  it("fit the time left, with a minute to confirm", () => {
    expect(deliveryChoices(55, 40)).toEqual([5, 10, 15, 30, 40, 45]);
    expect(deliveryChoices(61, 60)).toEqual([5, 10, 15, 30, 45, 60]);
    expect(deliveryChoices(60, 60)).not.toContain(60);
  });

  it("offer the shortest time when little is left, and nothing when too little", () => {
    expect(deliveryChoices(5, 60)).toEqual([5]);
    expect(deliveryChoices(4, 60)).toEqual([]);
    expect(deliveryChoices(-10, null)).toEqual([]);
  });

  it("start from the usual time or the nearest shorter one", () => {
    expect(defaultChoice([5, 15, 30, 60], 45)).toBe(30);
    expect(defaultChoice([5, 15], 120)).toBe(15);
    expect(defaultChoice([30, 60], 10)).toBe(30);
    expect(defaultChoice([30, 60], null)).toBe(30);
    expect(defaultChoice([], 60)).toBeUndefined();
  });
});

describe("a checker's job", () => {
  const base = {
    release_reason: null,
    order_status: "assigned" as const,
    upload_due_at: inMinutes(10),
  };

  it.each([
    [{}, "active"],
    [{ upload_due_at: inMinutes(0) }, "late"],
    [{ order_status: "delivered" as const }, "delivered"],
    [{ order_status: "completed" as const }, "completed"],
    [{ order_status: "cancelled" as const }, "cancelled"],
    [{ release_reason: "missed_deadline" as const, order_status: null }, "missed"],
    [{ release_reason: "order_cancelled" as const, order_status: null }, "cancelled"],
    [{ release_reason: "admin_action" as const, order_status: null }, "released"],
    [{ release_reason: "seller_suspended" as const, order_status: null }, "released"],
  ])("with %j is %s", (changes, expected) => {
    expect(jobState({ ...base, ...changes }, NOW)).toBe(expected);
  });

  it("treats an unknown blocker as not allowed", () => {
    expect(toBlocker(null)).toBeNull();
    expect(toBlocker("job_limit")).toBe("job_limit");
    expect(toBlocker("something_new")).toBe("suspended");
    for (const message of Object.values(BOOKING_BLOCKERS)) {
      expect(message.detail).not.toBe("");
    }
  });

  it("lists required uploads once, adding a requested screenshot", () => {
    expect(requiredReportLabels(["similarity_report", "ai_report"], true)).toBe(
      "AI report, Similarity report, Screenshot",
    );
    expect(requiredReportLabels(["screenshot"], true)).toBe("Screenshot");
  });
});

describe("orders needing attention", () => {
  const order = (changes: Partial<QueueRow> = {}): QueueRow => ({
    status: "available",
    buyer_deadline_at: inMinutes(120),
    upload_due_at: null,
    document_scan: "clean",
    payment_pending: false,
    free_checkers: 2,
    ...changes,
  });
  const reasons = (changes: Partial<QueueRow>) => attentionReasons(order(changes), NOW);

  it("is empty for orders that are progressing", () => {
    expect(reasons({})).toEqual([]);
    expect(reasons({ status: "assigned", upload_due_at: inMinutes(5) })).toEqual([]);
    expect(reasons({ status: "awaiting_payment", document_scan: "pending" })).toEqual([]);
  });

  it.each([
    [{ document_scan: "pending" }, "The file needs a security scan"],
    [{ document_scan: "infected" }, "The file failed the security scan"],
    [{ free_checkers: 0 }, "No checker can take it now"],
    [{ buyer_deadline_at: inMinutes(20) }, "Under 30 minutes left and not booked"],
    [{ buyer_deadline_at: inMinutes(8) }, "Too little time left to book"],
    [{ buyer_deadline_at: inMinutes(-1) }, "Deadline passed, not yet processed"],
    [
      { buyer_deadline_at: inMinutes(-1), payment_pending: true },
      "Deadline passed: decide the pending payment",
    ],
    [
      { status: "awaiting_payment" as const, payment_pending: true },
      "A payment is waiting to be confirmed",
    ],
    [
      { status: "assigned" as const, upload_due_at: inMinutes(-1) },
      "Upload time passed, not yet processed",
    ],
  ])("reports %j", (changes, expected) => {
    expect(reasons(changes)).toEqual([expected]);
  });

  it("sorts orders into views", () => {
    expect(inView(order(), "waiting", NOW)).toBe(true);
    expect(inView(order(), "attention", NOW)).toBe(false);
    expect(inView(order({ status: "assigned" }), "working", NOW)).toBe(true);
    expect(inView(order({ status: "awaiting_payment" }), "unpaid", NOW)).toBe(true);
    expect(toQueueView("waiting")).toBe("waiting");
    for (const value of [undefined, "nonsense", "toString", ["all"]]) {
      expect(toQueueView(value)).toBe("attention");
    }
  });

  it("notices a stopped scheduler", () => {
    expect(isSchedulerStale(null, NOW)).toBe(true);
    expect(isSchedulerStale(inMinutes(-4), NOW)).toBe(false);
    expect(isSchedulerStale(inMinutes(-6), NOW)).toBe(true);
  });
});
