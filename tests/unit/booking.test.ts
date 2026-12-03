import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

const rpc = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createSupabaseAdminClient: () => ({ rpc }) }));

const { runDeadlineSweep, runScheduledDeadlines } = await import(
  "@/features/booking/deadlines.server"
);
const job = await import("@/app/api/jobs/deadlines/route");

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

describe("the deadline check", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  const answer = (due: string[], outcomes: Record<string, string | Error> = {}) =>
    rpc.mockImplementation(async (name: string, args: { p_order_id?: string }) => {
      if (name === "due_deadlines") return { data: due, error: null };
      if (name === "record_job_run") return { data: null, error: null };
      const outcome = outcomes[args.p_order_id!] ?? "reopened";
      return outcome instanceof Error
        ? { data: null, error: { code: "40001", message: outcome.message } }
        : { data: outcome, error: null };
    });

  it("carries on past an order that fails", async () => {
    answer(["a", "b", "c"], { b: new Error("fixture failure"), c: "cancelled" });
    await expect(runDeadlineSweep()).resolves.toEqual({
      due: 3,
      outcomes: { reopened: 1, cancelled: 1 },
      errors: 1,
    });
    expect(rpc).not.toHaveBeenCalledWith("record_job_run", expect.anything());
  });

  it("records only scheduled runs, with their failures", async () => {
    answer(["a"], { a: new Error("fixture failure") });
    await runScheduledDeadlines();
    expect(rpc).toHaveBeenCalledWith("record_job_run", {
      p_job: "deadlines",
      p_failures: 1,
    });
  });

  it("reports that it did not run", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "fixture" } });
    await expect(runScheduledDeadlines()).resolves.toBeNull();
    // The failure is also reported to the administrator, without any detail.
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith("record_system_fault", {
      p_key: "job:deadlines",
      p_summary: "The deadline check could not run.",
    });
  });

  describe("scheduled endpoint", () => {
    const secret = "fixture-cron-secret-0000000000000000";
    const call = (authorization?: string) =>
      job.POST(
        new NextRequest("http://localhost/api/jobs/deadlines", {
          method: "POST",
          headers: authorization ? { authorization } : {},
        }),
      );

    beforeEach(() => vi.stubEnv("CRON_SECRET", secret));

    it("is off without a long enough secret", async () => {
      vi.stubEnv("CRON_SECRET", "short");
      expect((await call("Bearer short")).status).toBe(503);
      expect(rpc).not.toHaveBeenCalled();
    });

    it.each([undefined, "Bearer wrong", secret, `Bearer ${secret}x`])(
      "refuses %j",
      async (authorization) => {
        expect((await call(authorization)).status).toBe(401);
        expect(rpc).not.toHaveBeenCalled();
      },
    );

    it("returns counts only", async () => {
      answer(["3f0e8c9a-order"]);
      const response = await call(`Bearer ${secret}`);
      expect(response.status).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const body = await response.text();
      expect(JSON.parse(body)).toEqual({ due: 1, outcomes: { reopened: 1 }, errors: 0 });
      expect(body).not.toContain("3f0e8c9a");
    });

    it("fails visibly when an order or the whole run fails", async () => {
      answer(["a"], { a: new Error("fixture failure") });
      expect((await call(`Bearer ${secret}`)).status).toBe(502);
      rpc.mockResolvedValue({ data: null, error: { code: "XX000", message: "fixture" } });
      expect((await call(`Bearer ${secret}`)).status).toBe(500);
    });
  });
});
