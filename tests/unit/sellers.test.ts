import { describe, expect, it } from "vitest";

import { checkTypeCode, checkTypeSchema } from "@/features/catalog/schemas";
import { sellerPermissions } from "@/features/sellers/permissions";
import {
  applicationReviewSchema,
  applicationSchema,
  rateProposalSchema,
  rateSchema,
  suspensionSchema,
} from "@/features/sellers/schemas";
import { parseKesToCents } from "@/lib/money";
import { validate } from "@/lib/validation";

const ID = "3f0e8c9a-5b1d-4c7e-9a2f-1d6b4e8c0a11";

const application = {
  experience: "Fixture experience of at least twenty characters",
  toolsDescription: "Fixture tools",
  phone: "0712 345 678",
  telegramUsername: "@fixture_user",
  deliveryMinutes: "60",
  [`rate_${ID}`]: "150.50",
};

describe("rates", () => {
  it.each([
    ["150", 15000],
    ["1,250", 125000],
    ["99.5", 9950],
    ["0.1", 10],
    ["19.99", 1999],
  ])("reads %j as exact cents", (input, cents) => {
    expect(parseKesToCents(input)).toBe(cents);
  });

  it.each(["", "-5", "12.345", "1e3", "abc", "12."])("rejects %j", (input) => {
    expect(parseKesToCents(input)).toBeNull();
  });

  it("asks for a check type when none was chosen", () => {
    expect(validate(rateProposalSchema, { rate: "100" })).toMatchObject({
      ok: false,
      fieldErrors: { serviceTypeId: ["Choose a check type"] },
    });
  });

  it("enforces the allowed range", () => {
    expect(rateSchema.safeParse("0.99").success).toBe(false);
    expect(rateSchema.safeParse("100000").success).toBe(true);
    expect(rateSchema.safeParse("100000.01").success).toBe(false);
  });
});

describe("seller application", () => {
  it("collects filled rate fields and normalises contacts", () => {
    const result = validate(applicationSchema, {
      ...application,
      rate_6a1f0c2e_blank: "",
      status: "approved",
    });
    expect(result).toEqual({
      ok: true,
      data: {
        experience: application.experience,
        toolsDescription: "Fixture tools",
        phone: "+254712345678",
        telegramUsername: "fixture_user",
        deliveryMinutes: 60,
        rates: [{ service_type_id: ID, rate_kes_cents: 15050 }],
      },
    });
  });

  it("needs at least one rate", () => {
    expect(validate(applicationSchema, { ...application, [`rate_${ID}`]: " " })).toMatchObject({
      ok: false,
      fieldErrors: { rates: expect.any(Array) },
    });
  });

  it("marks the field holding a bad rate or identifier", () => {
    const result = validate(applicationSchema, {
      ...application,
      [`rate_${ID}`]: "free",
      rate_nope: "10",
    });
    expect(result).toMatchObject({
      ok: false,
      fieldErrors: { [`rate_${ID}`]: expect.any(Array), rate_nope: expect.any(Array) },
    });
  });

  it("reports every invalid field at once, including missing rates", () => {
    const result = validate(applicationSchema, {
      ...application,
      [`rate_${ID}`]: "",
      experience: "short",
      phone: "",
      telegramUsername: "no spaces!",
      deliveryMinutes: "",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(Object.keys(result.fieldErrors).sort()).toEqual([
      "deliveryMinutes",
      "experience",
      "phone",
      "rates",
      "telegramUsername",
    ]);
  });
});

describe("administrator decisions", () => {
  it("require a reason to reject but not to approve", () => {
    const base = { applicationId: ID, note: "" };
    expect(validate(applicationReviewSchema, { ...base, decision: "approve" }).ok).toBe(true);
    expect(validate(applicationReviewSchema, { ...base, decision: "reject" })).toMatchObject({
      ok: false,
      fieldErrors: { note: expect.any(Array) },
    });
    expect(validate(applicationReviewSchema, base).ok).toBe(false);
  });

  it("require a reason to suspend", () => {
    expect(validate(suspensionSchema, { sellerId: ID, note: "   " }).ok).toBe(false);
  });
});

describe("checker permissions", () => {
  const allowed = (input: Parameters<typeof sellerPermissions>[0]) =>
    sellerPermissions(input).map((permission) => permission.allowed);

  it("blocks work while suspended but keeps earnings visible", () => {
    expect(allowed({ status: "suspended", deliveryMinutes: 60, approvedRates: 1 })).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("needs an approved rate and delivery time before booking", () => {
    const [, booking] = sellerPermissions({
      status: "active",
      deliveryMinutes: null,
      approvedRates: 0,
    });
    expect(booking).toMatchObject({
      allowed: false,
      detail: "You still need an approved rate and a delivery time.",
    });
    expect(allowed({ status: "active", deliveryMinutes: 60, approvedRates: 1 })).toEqual([
      true,
      true,
      true,
    ]);
  });
});

describe("check types", () => {
  it("derives a database-safe code", () => {
    expect(checkTypeCode("  AI & Similarity (Full)! ")).toBe("ai_similarity_full");
    expect(checkTypeCode(`${"a".repeat(39)} b`)).toBe("a".repeat(39));
  });

  it("needs at least one required upload", () => {
    expect(validate(checkTypeSchema, { name: "Fixture check" }).ok).toBe(false);
    expect(
      validate(checkTypeSchema, { name: "Fixture check", screenshot: "on", ai_report: "on" }),
    ).toMatchObject({ ok: true, data: { required: ["ai_report", "screenshot"] } });
  });
});
