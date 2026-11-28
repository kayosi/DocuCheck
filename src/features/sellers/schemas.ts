import { z } from "zod";

import { parseKesToCents } from "@/lib/money";
import { phoneSchema, uuidSchema } from "@/lib/validation";

import { MAX_RATE_CENTS, MIN_RATE_CENTS } from "./rules";

const AMOUNT_MESSAGE = "Enter an amount from KES 1 to KES 100,000, for example 150 or 99.50";

function toRateCents(raw: string): number | null {
  const cents = parseKesToCents(raw);
  return cents !== null && cents >= MIN_RATE_CENTS && cents <= MAX_RATE_CENTS ? cents : null;
}

/** A typed KES amount, as integer cents. */
export const rateSchema = z
  .string({ error: AMOUNT_MESSAGE })
  .trim()
  .transform((raw, context) => {
    const cents = toRateCents(raw);
    if (cents !== null) return cents;
    context.addIssue({ code: "custom", message: AMOUNT_MESSAGE });
    return z.NEVER;
  });

export const deliveryMinutesSchema = z.coerce
  .number({ error: "Choose a delivery time" })
  .int("Choose a delivery time")
  .min(5, "Choose a delivery time")
  .max(10080, "Choose a delivery time");

const text = (label: string, min: number, max: number) =>
  z
    .string({ error: label })
    .trim()
    .min(min, `${label} (at least ${min} characters)`)
    .max(max, `Use ${max} characters or fewer`);

const optionalNote = z.string().trim().max(1000, "Use 1000 characters or fewer").default("");

const reason = text("Give a reason", 5, 1000);

const telegramSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/^@/, ""))
  .pipe(
    z.union([
      z.literal(""),
      z.string().regex(/^[A-Za-z0-9_]{5,32}$/, "Use 5 to 32 letters, numbers or underscores"),
    ]),
  )
  .default("");

const applicationFields = z.object({
  experience: text("Describe your experience", 20, 2000),
  toolsDescription: text("Name the tools you use", 5, 1000),
  phone: phoneSchema,
  telegramUsername: telegramSchema,
  deliveryMinutes: deliveryMinutesSchema,
});

/**
 * The application form: the fields above plus one optional
 * "rate_<check type id>" field per available check type. All problems are
 * reported together.
 */
export const applicationSchema = z
  .record(z.string(), z.string())
  .transform((input, context) => {
    const fields = applicationFields.safeParse(input);
    for (const issue of fields.error?.issues ?? []) {
      context.addIssue({ code: "custom", path: [...issue.path], message: issue.message });
    }

    const rates: { service_type_id: string; rate_kes_cents: number }[] = [];
    let invalid = false;
    for (const [key, value] of Object.entries(input)) {
      if (!key.startsWith("rate_") || value.trim() === "") continue;
      const id = uuidSchema.safeParse(key.slice("rate_".length));
      const cents = toRateCents(value);
      if (id.success && cents !== null) {
        rates.push({ service_type_id: id.data, rate_kes_cents: cents });
      } else {
        invalid = true;
        context.addIssue({ code: "custom", path: [key], message: AMOUNT_MESSAGE });
      }
    }
    if (rates.length === 0 && !invalid) {
      context.addIssue({
        code: "custom",
        path: ["rates"],
        message: "Propose a rate for at least one check type",
      });
    }
    if (!fields.success || invalid || rates.length === 0) return z.NEVER;
    return { ...fields.data, rates };
  });

const checkTypeId = z.uuid({ error: "Choose a check type" });

export const rateProposalSchema = z.object({ serviceTypeId: checkTypeId, rate: rateSchema });

export const deliveryTimeSchema = z.object({ deliveryMinutes: deliveryMinutesSchema });

const decision = z.enum(["approve", "reject"], { error: "Choose approve or reject" });

/** A rejection must say why; the note is shown to the person affected. */
const withReasonOnReject = <T extends { decision: "approve" | "reject"; note: string }>(
  value: T,
  context: z.RefinementCtx,
) => {
  if (value.decision === "reject" && value.note.length < 5) {
    context.addIssue({
      code: "custom",
      path: ["note"],
      message: "Give a reason for rejecting (at least 5 characters)",
    });
  }
};

export const applicationReviewSchema = z
  .object({ applicationId: uuidSchema, decision, note: optionalNote })
  .superRefine(withReasonOnReject);

export const rateDecisionSchema = z
  .object({ rateId: uuidSchema, decision, note: optionalNote })
  .superRefine(withReasonOnReject);

export const setRateSchema = z.object({
  sellerId: uuidSchema,
  serviceTypeId: checkTypeId,
  rate: rateSchema,
  note: optionalNote,
});

export const suspensionSchema = z.object({ sellerId: uuidSchema, note: reason });
