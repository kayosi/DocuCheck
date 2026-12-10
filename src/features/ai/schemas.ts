import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

import { MAX_MESSAGE_CHARS } from "./rules";

const serviceCode = z.string().regex(/^[a-z][a-z_]{1,30}$/, "Choose a service");

export const subscribeSchema = z.object({
  planId: uuidSchema,
  expectedPrice: z.coerce.number().int().positive(),
  requestId: uuidSchema,
});

export const startConversationSchema = z.object({ service: serviceCode });

export const sendMessageSchema = z.object({
  conversationId: uuidSchema,
  content: z
    .string({ error: "Write a message" })
    .trim()
    .min(1, "Write a message")
    .max(MAX_MESSAGE_CHARS, `Use ${MAX_MESSAGE_CHARS} characters or fewer`),
});

export const deleteConversationSchema = z.object({ conversationId: uuidSchema, service: serviceCode });

export const saveServiceSchema = z.object({
  code: serviceCode,
  name: z.string().trim().min(2, "Enter a name").max(80, "Use 80 characters or fewer"),
  description: z.string().trim().min(2, "Enter a description").max(400, "Use 400 characters or fewer"),
  provider: z.enum(["anthropic", "openai"], { error: "Choose a provider" }),
  model: z.string().trim().max(100, "Use 100 characters or fewer"),
  systemPrompt: z
    .string()
    .trim()
    .min(10, "Write at least 10 characters")
    .max(4000, "Use 4000 characters or fewer"),
  enabled: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
});

const kesToCents = z
  .string({ error: "Enter a price" })
  .trim()
  .regex(/^\d{1,9}(\.\d{1,2})?$/, "Enter a price in KES like 500 or 499.50")
  .transform((value) => Math.round(Number(value) * 100))
  .refine((cents) => cents > 0, "The price must be more than zero");

/** Services of a plan arrive as include_<code> and quota_<code> form fields. */
export const savePlanSchema = z
  .object({
    planId: z.union([uuidSchema, z.literal("")]).optional(),
    code: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9_-]{1,40}$/, "Use 2 to 41 letters, numbers, - or _"),
    name: z.string().trim().min(2, "Enter a name").max(80, "Use 80 characters or fewer"),
    description: z.string().trim().max(400, "Use 400 characters or fewer").optional(),
    priceKes: kesToCents,
    durationDays: z.coerce
      .number({ error: "Enter the number of days" })
      .int()
      .min(1, "At least 1 day")
      .max(366, "At most 366 days"),
    active: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  })
  .catchall(z.string());

export function planServicesFrom(
  values: Record<string, unknown>,
): { code: string; quota: number }[] | { error: string } {
  const services: { code: string; quota: number }[] = [];
  for (const [key, value] of Object.entries(values)) {
    const match = /^include_([a-z][a-z_]{1,30})$/.exec(key);
    if (!match || (value !== "on" && value !== "true")) continue;
    const code = match[1]!;
    const quota = Number(values[`quota_${code}`]);
    if (!Number.isInteger(quota) || quota < 1 || quota > 100000) {
      return { error: "Give every included service a message quota between 1 and 100000." };
    }
    services.push({ code, quota });
  }
  return services.length > 0 ? services : { error: "Choose at least one service for the plan." };
}

export const grantSubscriptionSchema = z.object({
  buyerId: uuidSchema,
  planId: uuidSchema,
  days: z.union([z.literal(""), z.coerce.number().int().min(1).max(366)]).optional(),
  note: z.string().trim().min(3, "Give a reason").max(500, "Use 500 characters or fewer"),
});

export const cancelSubscriptionSchema = z.object({
  subscriptionId: uuidSchema,
  reason: z.string().trim().min(3, "Give a reason").max(500, "Use 500 characters or fewer"),
});

const PRICE_MESSAGE = "Enter a price from 0 to 10,000, or leave both empty if you do not know it";
const optionalPrice = z
  .string()
  .trim()
  .transform((raw, context) => {
    if (raw === "") return null;
    if (/^\d{1,5}(\.\d{1,4})?$/.test(raw) && Number(raw) <= 10_000) return Number(raw);
    context.addIssue({ code: "custom", message: PRICE_MESSAGE });
    return z.NEVER;
  });

export const serviceCostsSchema = z
  .object({ code: serviceCode, input: optionalPrice, output: optionalPrice })
  .superRefine((value, context) => {
    if ((value.input === null) !== (value.output === null)) {
      context.addIssue({ code: "custom", path: ["output"], message: "Enter both prices, or leave both empty" });
    }
  });
