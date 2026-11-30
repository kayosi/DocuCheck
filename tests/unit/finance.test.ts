import { beforeEach, describe, expect, it, vi } from "vitest";

import { recordDifferences } from "@/features/finance/matching";
import { summariseBooks } from "@/features/finance/rules";
import {
  cashRefundSchema,
  confirmPaymentSchema,
  adjustCreditSchema,
} from "@/features/finance/schemas";
import { evidenceContentProblem } from "@/features/payments/evidence-inspect";
import { formatAmount } from "@/features/payments/format";
import { splitInstructions } from "@/features/payments/instructions";
import { evidenceProblem, evidenceTypeFor, MAX_EVIDENCE_BYTES } from "@/features/payments/rules";
import { submitPaymentSchema } from "@/features/payments/schemas";
import { paymentMethodSchema } from "@/features/pricing/schemas";
import { parseNairobiDateTime } from "@/lib/dates";

import { pdf } from "./files";

const ID = "3f0e8c9a-5b1d-4c7e-9a2f-1d6b4e8c0a11";

describe("the books", () => {
  it("shows each balance as a positive amount in its ordinary direction", () => {
    // A KES 259 order paid and delivered, with KES 100 earned and KES 40 paid out.
    const books = summariseBooks({
      cash: 21_900,
      sales: -25_900,
      seller_cost: 10_000,
      seller_payable: -6_000,
    });
    expect(books).toEqual({
      cash: 21_900,
      heldForOrders: 0,
      owedByBuyers: 0,
      creditOwed: 0,
      owedToSellers: 6_000,
      sales: 25_900,
      sellerCost: 10_000,
      adjustments: 0,
      margin: 15_900,
    });
  });

  it("takes added credit out of the margin", () => {
    expect(summariseBooks({ credit_adjustments: 500, buyer_credit: -500 })).toMatchObject({
      creditOwed: 500,
      adjustments: 500,
      margin: -500,
    });
    expect(Object.is(summariseBooks({}).creditOwed, 0)).toBe(true);
  });
});

describe("comparing a record with a payment", () => {
  const now = Date.parse("2026-11-29T09:00:00Z");
  const asked = {
    currency: "USDT",
    expected_amount: "2.320000",
    expected_receiver: "AbC-123",
    orderedAt: "2026-11-29T08:00:00Z",
  };
  const record = {
    currency: "USDT",
    amount: 2.32,
    receiver: " abc-123 ",
    paid_at: "2026-11-29T08:30:00Z",
  };
  const differences = (change: Partial<typeof record>) =>
    recordDifferences(asked, { ...record, ...change }, now);

  it("accepts the same money", () => {
    expect(differences({})).toEqual([]);
    expect(differences({ paid_at: "2026-11-29T07:56:00Z" })).toEqual([]);
  });

  it.each([
    [{ amount: 2.319999 }, ["amount"]],
    [{ amount: 2.33 }, ["amount"]],
    [{ currency: "KES" }, ["currency"]],
    [{ receiver: "abc-124" }, ["receiving account"]],
    [{ paid_at: "2026-11-29T07:54:00Z" }, ["payment time"]],
    [{ paid_at: "2026-11-29T09:06:00Z" }, ["payment time"]],
    [{ amount: 1, receiver: "other" }, ["amount", "receiving account"]],
  ])("names what differs in %j", (change, expected) => {
    expect(differences(change)).toEqual(expected);
  });
});

describe("reading a date typed by an administrator", () => {
  it("treats it as Kenyan time", () => {
    expect(parseNairobiDateTime("2026-11-29T12:30")).toBe("2026-11-29T09:30:00.000Z");
    expect(parseNairobiDateTime("2026-11-29T00:30:15")).toBe("2026-11-28T21:30:15.000Z");
  });

  it.each(["", "2026-02-31T10:00", "2026-13-01T10:00", "29/11/2026 10:00", "2026-11-29"])(
    "refuses %j",
    (value) => expect(parseNairobiDateTime(value)).toBeNull(),
  );
});

describe("payment forms", () => {
  const submit = { orderId: ID, requestId: ID, transactionId: " M_P_0001 " };

  it("accepts a transaction ID, with or without a screenshot", () => {
    expect(submitPaymentSchema.parse({ ...submit, evidenceUploadId: "" })).toEqual({
      orderId: ID,
      requestId: ID,
      transactionId: "M_P_0001",
      evidenceUploadId: undefined,
    });
    expect(submitPaymentSchema.parse({ ...submit, evidenceUploadId: ID }).evidenceUploadId).toBe(
      ID,
    );
  });

  it.each(["", "abc", "has space", "x".repeat(129), "<script>"])(
    "refuses the transaction ID %j",
    (transactionId) => {
      expect(submitPaymentSchema.safeParse({ ...submit, transactionId }).success).toBe(false);
    },
  );

  const confirm = {
    paymentId: ID,
    currency: "USDT",
    amount: "2.320000",
    receiverChoice: "expected",
    expectedReceiver: "123456789",
    paidAt: "2026-11-29T12:30",
  };

  it("requires every payment detail from the administrator", () => {
    expect(confirmPaymentSchema.parse(confirm)).toMatchObject({
      amount: "2.320000",
      recordMismatch: false,
    });
    for (const field of ["currency", "amount", "receiverChoice", "paidAt"] as const) {
      expect(confirmPaymentSchema.safeParse({ ...confirm, [field]: "" }).success, field).toBe(
        false,
      );
    }
    expect(
      confirmPaymentSchema.safeParse({ ...confirm, receiverChoice: "other" }).success,
    ).toBe(false);
  });

  it.each(["0", "-1", "1e3", "2.123456789", "1,000", "NaN"])(
    "refuses the received amount %j",
    (amount) => {
      expect(confirmPaymentSchema.safeParse({ ...confirm, amount }).success).toBe(false);
    },
  );

  it("converts credit and refund amounts to exact cents", () => {
    const base = { buyerId: ID, requestId: ID, note: "Fixture reason" };
    expect(
      adjustCreditSchema.parse({ ...base, direction: "remove", amount: "10.05" }).amount,
    ).toBe(1005);
    const refund = { ...base, amount: "259", method: "mpesa", reference: "FIXTURE123" };
    expect(cashRefundSchema.parse(refund).amount).toBe(25_900);
    for (const change of [{ amount: "0" }, { amount: "100000.01" }, { method: "card" }]) {
      expect(cashRefundSchema.safeParse({ ...refund, ...change }).success).toBe(false);
    }
    expect(cashRefundSchema.safeParse({ ...refund, reference: " " }).success).toBe(false);
  });

  it("allows Binance checking only for a USDT account with a numeric ID", () => {
    const method = {
      currency: "USDT",
      name: "Binance Pay",
      receiver: "123456789",
      provider: "binance_pay",
    };
    expect(paymentMethodSchema.safeParse(method).success).toBe(true);
    expect(paymentMethodSchema.safeParse({ ...method, currency: "KES" }).success).toBe(false);
    expect(paymentMethodSchema.safeParse({ ...method, receiver: "me@x.test" }).success).toBe(
      false,
    );
  });
});

describe("screenshots", () => {
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from("....IHDR....IDAT....IEND....", "latin1"),
  ]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);

  it("accepts only the listed kinds and sizes", () => {
    expect(evidenceTypeFor("Receipt.PNG")).toBe("image/png");
    expect(evidenceTypeFor("a.jpeg")).toBe("image/jpeg");
    for (const name of ["a.gif", "a.svg", "a.html", "a.png.exe", "png"]) {
      expect(evidenceTypeFor(name), name).toBeNull();
    }
    expect(evidenceProblem("a.png", 0)).toBeTruthy();
    expect(evidenceProblem("a.png", MAX_EVIDENCE_BYTES + 1)).toBeTruthy();
    expect(evidenceProblem("a.png", MAX_EVIDENCE_BYTES)).toBeNull();
  });

  it("reads the content, not the name", () => {
    expect(evidenceContentProblem(png, "image/png")).toBeNull();
    expect(evidenceContentProblem(jpeg, "image/jpeg")).toBeNull();
    expect(evidenceContentProblem(pdf(), "application/pdf")).toBeNull();
    expect(evidenceContentProblem(png, "image/jpeg")).toBeTruthy();
    expect(evidenceContentProblem(jpeg, "image/png")).toBeTruthy();
    expect(evidenceContentProblem(png.subarray(0, 12), "image/png")).toBeTruthy();
    expect(evidenceContentProblem(Buffer.from("<html>"), "application/pdf")).toBeTruthy();
  });
});

describe("payment instructions", () => {
  const request = (id: string, cents: number, superseded: string | null) => ({
    id,
    settles_kes_cents: cents,
    superseded_at: superseded,
    created_at: "2026-11-29T08:00:00Z",
  });

  it("offers current details for the amount still owed, and keeps replaced ones", () => {
    const result = splitInstructions(
      [
        request("now", 20_000, null),
        request("replaced", 20_000, "2026-11-29T08:30:00Z"),
        request("other-amount", 25_900, "2026-11-29T08:10:00Z"),
      ],
      20_000,
    );
    expect(result.current.map((r) => r.id)).toEqual(["now"]);
    expect(result.earlier.map((r) => r.id)).toEqual(["replaced"]);
  });

  it("writes amounts in their own currency", () => {
    expect(formatAmount("KES", "259.00")).toContain("259");
    expect(formatAmount("USDT", "2.32000000")).toBe("2.32 USDT");
    expect(formatAmount("BNB", "1")).toBe("1 BNB");
  });
});

describe("the scheduled payment check route", () => {
  const runPaymentCheck = vi.fn();
  vi.doMock("@/features/payments/verification.server", () => ({ runPaymentCheck }));
  const SECRET = "fixture-cron-secret-of-at-least-32-characters";

  const call = async (authorization?: string) => {
    const { NextRequest } = await import("next/server");
    const { POST } = await import("@/app/api/jobs/payments/route");
    return POST(
      new NextRequest("http://localhost/api/jobs/payments", {
        method: "POST",
        headers: authorization ? { authorization } : {},
      }),
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CRON_SECRET", SECRET);
    runPaymentCheck.mockResolvedValue({
      mode: "automatic",
      pending: 2,
      sync: "done",
      records: 1,
      errors: 0,
      outcomes: { "payment-id-1": "released", "payment-id-2": "not_found" },
      message: null,
    });
  });

  it("is off until a long secret is set", async () => {
    vi.stubEnv("CRON_SECRET", "short");
    expect((await call("Bearer short")).status).toBe(503);
    expect(runPaymentCheck).not.toHaveBeenCalled();
  });

  it.each([undefined, SECRET, `Bearer ${SECRET}x`, "Bearer "])(
    "refuses %j",
    async (header) => {
      expect((await call(header)).status).toBe(401);
      expect(runPaymentCheck).not.toHaveBeenCalled();
    },
  );

  it("returns counts and no identifiers", async () => {
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const text = await response.text();
    expect(text).not.toContain("payment-id");
    expect(JSON.parse(text)).toMatchObject({ outcomes: { released: 1, not_found: 1 } });
  });

  it("fails loudly so a scheduler can raise an alert", async () => {
    runPaymentCheck.mockResolvedValue(null);
    expect((await call(`Bearer ${SECRET}`)).status).toBe(500);
    runPaymentCheck.mockResolvedValue({ sync: "failed", errors: 0, outcomes: {} });
    expect((await call(`Bearer ${SECRET}`)).status).toBe(502);
  });
});
