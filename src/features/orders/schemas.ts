import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

import { EVIDENCE_NOTE_MAX } from "./rules";

// The price itself is never submitted: only which price and exchange rate the
// buyer saw. The database computes the amounts.

export const placeOrderSchema = z.object({
  uploadId: z.uuid({ error: "Upload your document" }),
  priceId: z.uuid({ error: "Choose a check type and deadline" }),
  exchangeRateId: z.coerce.number().int().positive(),
  requiresScreenshot: z
    .literal("on")
    .optional()
    .transform((value) => value === "on"),
  evidenceNote: z
    .string()
    .trim()
    .max(EVIDENCE_NOTE_MAX, `Use ${EVIDENCE_NOTE_MAX} characters or fewer`)
    .default(""),
});

export const cancelOrderSchema = z.object({ orderId: uuidSchema });
