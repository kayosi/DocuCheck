import { describe, expect, it } from "vitest";

import {
  createHomeworkSchema,
  formatAmount,
  messageSchema,
  parseAmountToCents,
  paySchema,
} from "@/features/homework/rules";

const id = "3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f";

describe("homework rules", () => {
  it("reads amounts without floating point", () => {
    expect(parseAmountToCents("1,500")).toBe(150000);
    expect(parseAmountToCents("99.5")).toBe(9950);
    expect(parseAmountToCents("abc")).toBeNull();
    expect(parseAmountToCents("-5")).toBeNull();
    expect(parseAmountToCents("")).toBeNull();
  });

  it("formats an amount with its currency", () => {
    expect(formatAmount(150000, "KES")).toBe("KES 1,500.00");
    expect(formatAmount(2550, "USDT")).toBe("USDT 25.50");
  });

  it("accepts a well formed request and rejects a bad one", () => {
    const ok = {
      requestId: id,
      uploadId: null,
      notes: "Essay",
      dueAt: "2027-01-05T10:00:00.000Z",
      amount: "",
      currency: "KES",
    };
    expect(createHomeworkSchema.safeParse(ok).success).toBe(true);
    expect(createHomeworkSchema.safeParse({ ...ok, currency: "EUR" }).success).toBe(false);
    expect(createHomeworkSchema.safeParse({ ...ok, dueAt: "tomorrow" }).success).toBe(false);
    expect(createHomeworkSchema.safeParse({ ...ok, notes: "x".repeat(4001) }).success).toBe(false);
  });

  it("needs a transaction ID without spaces", () => {
    const base = { id, method: "Binance Pay", reference: "BIN123456" };
    expect(paySchema.safeParse(base).success).toBe(true);
    expect(paySchema.safeParse({ ...base, reference: "BIN 123" }).success).toBe(false);
    expect(paySchema.safeParse({ ...base, reference: "ab" }).success).toBe(false);
  });

  it("limits a message to 2000 characters", () => {
    expect(messageSchema.safeParse({ id, body: " " }).success).toBe(false);
    expect(messageSchema.safeParse({ id, body: "x".repeat(2001) }).success).toBe(false);
    expect(messageSchema.safeParse({ id, body: "Hello" }).success).toBe(true);
  });
});
