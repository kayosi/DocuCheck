import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

import { HELP_CLAIM_CATEGORIES, ORDER_CLAIM_CATEGORIES } from "./status";

const description = z
  .string({ error: "Describe the problem" })
  .trim()
  .min(10, "Describe the problem in at least 10 characters")
  .max(2000, "Use 2000 characters or fewer");

const optionalOrder = z
  .string()
  .optional()
  .transform((value) => value || undefined)
  .pipe(uuidSchema.optional());

export const orderClaimSchema = z.object({
  orderId: uuidSchema,
  category: z.enum(ORDER_CLAIM_CATEGORIES, { error: "Choose what is wrong" }),
  description,
});

export const helpClaimSchema = z.object({
  orderId: optionalOrder,
  category: z.enum(HELP_CLAIM_CATEGORIES, { error: "Choose what you need help with" }),
  description,
});

const answer = z
  .string({ error: "Write your answer" })
  .trim()
  .min(5, "Write at least 5 characters")
  .max(1000, "Use 1000 characters or fewer");

export const sellerResponseSchema = z.object({
  orderId: uuidSchema,
  claimId: uuidSchema,
  note: answer,
});

export const buyerCloseSchema = z.object({ orderId: uuidSchema, claimId: uuidSchema });

export const rejectCorrectionSchema = z.object({
  orderId: uuidSchema,
  claimId: uuidSchema,
  note: z
    .string({ error: "Describe what is still wrong" })
    .trim()
    .min(10, "Describe what is still wrong in at least 10 characters")
    .max(1000, "Use 1000 characters or fewer"),
});

export const resolveClaimSchema = z.object({
  claimId: uuidSchema,
  action: z.enum(["reject", "refund", "uphold", "send_back", "close"], {
    error: "Choose a decision",
  }),
  note: answer,
});
