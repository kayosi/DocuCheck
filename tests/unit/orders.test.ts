import { describe, expect, it } from "vitest";

import { orderableChecks } from "@/features/orders/ordering";
import {
  canBuyerCancel,
  owedCents,
  toOrderView,
  toPageNumber,
} from "@/features/orders/rules";
import { cancelOrderSchema, placeOrderSchema } from "@/features/orders/schemas";
import {
  canTransition,
  ORDER_STATUS,
  ORDER_TRANSITIONS,
  orderReference,
  timelineLabel,
} from "@/features/orders/status";
import { formatRate, formatTurnaround } from "@/features/pricing/rules";
import { exchangeRateSchema, priceSchema } from "@/features/pricing/schemas";
import { formatRemaining } from "@/lib/countdown";

describe("order status", () => {
  it("describes every status", () => {
    expect(Object.keys(ORDER_STATUS).sort()).toEqual(Object.keys(ORDER_TRANSITIONS).sort());
  });

  it("allows an order to reopen but not to skip payment or restart", () => {
    expect(canTransition("assigned", "available")).toBe(true);
    expect(canTransition("awaiting_payment", "assigned")).toBe(false);
    expect(canTransition("cancelled", "available")).toBe(false);
    expect(canTransition("completed", "cancelled")).toBe(false);
  });

  it("formats order references", () => {
    expect(orderReference(1001)).toBe("DC-1001");
  });
});

const ID = "3f0e8c9a-5b1d-4c7e-9a2f-1d6b4e8c0a11";
const later = new Date(Date.now() + 3_600_000).toISOString();
const earlier = new Date(Date.now() - 1000).toISOString();

describe("what a buyer is offered", () => {
  const order = (
    status: "awaiting_payment" | "available" | "cancelled",
    payments: ("pending" | "verified" | "rejected")[] = [],
    deadline = later,
  ) => ({
    status,
    buyer_deadline_at: deadline,
    payments: payments.map((p) => ({ status: p })),
  });

  it("allows cancelling only before any payment or release", () => {
    expect(canBuyerCancel(order("awaiting_payment"))).toBe(true);
    expect(canBuyerCancel(order("awaiting_payment", ["rejected"]))).toBe(true);
    expect(canBuyerCancel(order("awaiting_payment", [], earlier))).toBe(true);
    expect(canBuyerCancel(order("awaiting_payment", ["pending"]))).toBe(false);
    expect(canBuyerCancel(order("awaiting_payment", ["verified"]))).toBe(false);
    expect(canBuyerCancel(order("available"))).toBe(false);
    expect(canBuyerCancel(order("cancelled"))).toBe(false);
  });

  it("counts only what an open order still needs", () => {
    const charge = {
      price_kes_cents: 25_900,
      credit_applied_kes_cents: 5_900,
      settled_at: null as string | null,
      voided_at: null as string | null,
    };
    const owed = (status: "awaiting_payment" | "cancelled", change = {}) =>
      owedCents({ status, order_charges: { ...charge, ...change } });
    expect(owed("awaiting_payment")).toBe(20_000);
    expect(owed("awaiting_payment", { settled_at: earlier })).toBe(0);
    expect(owed("awaiting_payment", { voided_at: earlier })).toBe(0);
    expect(owed("cancelled")).toBe(0);
    expect(owedCents({ status: "awaiting_payment", order_charges: null })).toBe(0);
  });

  it("lists only available, priced checks with server-side amounts", () => {
    const type = (id: string, isActive = true) => ({
      id,
      name: id,
      description: "",
      required_report_kinds: ["ai_report" as const],
      is_active: isActive,
    });
    const price = (serviceTypeId: string, minutes: number, cents: number) => ({
      id: `${serviceTypeId}-${minutes}`,
      service_type_id: serviceTypeId,
      turnaround_minutes: minutes,
      price_kes_cents: cents,
      service_types: { name: serviceTypeId },
    });
    const checks = orderableChecks(
      [type("a"), type("unpriced"), type("retired", false)],
      [price("a", 120, 20000), price("a", 60, 30000), price("retired", 60, 100)],
      129.5,
    );
    expect(checks.map((c) => c.id)).toEqual(["a"]);
    expect(checks[0]!.options.map((o) => [o.minutes, o.usdt])).toEqual([
      [60, "2.32 USDT"],
      [120, "1.55 USDT"],
    ]);
  });
});

describe("order forms", () => {
  it("needs an upload and a price", () => {
    const result = placeOrderSchema.safeParse({
      uploadId: "",
      priceId: "",
      exchangeRateId: "1",
    });
    expect(result.error?.issues.map((i) => i.path[0])).toEqual(["uploadId", "priceId"]);
  });

  it("limits evidence instructions and ignores a missing checkbox", () => {
    const base = { uploadId: ID, priceId: ID, exchangeRateId: "3" };
    expect(placeOrderSchema.parse(base)).toMatchObject({
      requiresScreenshot: false,
      evidenceNote: "",
    });
    expect(
      placeOrderSchema.safeParse({ ...base, evidenceNote: "x".repeat(501) }).success,
    ).toBe(false);
    expect(cancelOrderSchema.safeParse({ orderId: "1" }).success).toBe(false);
  });

  it("reads prices and rates exactly", () => {
    const price = { serviceTypeId: ID, turnaroundMinutes: "60" };
    expect(priceSchema.parse({ ...price, price: "1,250.50" }).price).toBe(125050);
    for (const bad of ["0", "0.99", "100001", "12.345", "-5", "abc"]) {
      expect(priceSchema.safeParse({ ...price, price: bad }).success).toBe(false);
    }
    expect(
      priceSchema.safeParse({ ...price, turnaroundMinutes: "61", price: "5" }).success,
    ).toBe(false);
    expect(exchangeRateSchema.parse({ kesPerUsdt: "129.5025" }).kesPerUsdt).toBe(129.5025);
    for (const bad of ["0", "0.5", "129.50251", "1e3", ""]) {
      expect(exchangeRateSchema.safeParse({ kesPerUsdt: bad }).success).toBe(false);
    }
  });
});

describe("order wording", () => {
  it("formats times", () => {
    expect([30, 60, 360, 1440, 2880].map(formatTurnaround)).toEqual([
      "30 minutes",
      "1 hour",
      "6 hours",
      "24 hours",
      "2 days",
    ]);
    expect(formatRemaining(0)).toBe("Deadline passed");
    expect(formatRemaining(65)).toBe("1 min 05 s left");
    expect(formatRemaining(3 * 3600 + 120)).toBe("3 h 2 min left");
    expect(formatRemaining(2 * 86400 + 3600)).toBe("2 d 1 h left");
    expect(formatRate(129.5)).toBe("129.50");
    expect(formatRate(129.1234)).toBe("129.1234");
    expect(formatRate(130)).toBe("130.00");
  });

  it("reads list addresses defensively", () => {
    expect([toOrderView("open"), toOrderView("x"), toOrderView(["past"])]).toEqual([
      "open",
      "all",
      "all",
    ]);
    expect(["2", "0", "-1", "1e9", undefined].map(toPageNumber)).toEqual([2, 1, 1, 1, 1]);
  });

  it("names the first history entry", () => {
    expect(timelineLabel("awaiting_payment", true)).toBe("Order placed");
    expect(timelineLabel("cancelled", false)).toBe("Cancelled");
  });
});
