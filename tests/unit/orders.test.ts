import { describe, expect, it } from "vitest";

import { canTransition, ORDER_STATUS, ORDER_TRANSITIONS, orderReference } from "@/features/orders/status";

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
