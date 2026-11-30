import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

import { TRANSACTION_ID_PATTERN } from "./rules";

const TXID_MESSAGE = "Enter the transaction ID exactly as shown, without spaces";

export const transactionIdSchema = z
  .string({ error: TXID_MESSAGE })
  .trim()
  .regex(TRANSACTION_ID_PATTERN, TXID_MESSAGE);

export const submitPaymentSchema = z.object({
  orderId: uuidSchema,
  requestId: z.uuid({ error: "Choose how you paid" }),
  transactionId: transactionIdSchema,
  evidenceUploadId: z
    .union([z.literal(""), uuidSchema])
    .default("")
    .transform((id) => id || undefined),
});

export const paymentRefSchema = z.object({ orderId: uuidSchema, paymentId: uuidSchema });

export const applyCreditSchema = z.object({
  orderId: uuidSchema,
  // The amount shown on the button, so a stale page cannot spend a different one.
  amountCents: z.coerce.number().int().positive(),
});
