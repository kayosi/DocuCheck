import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

export const PAYOUT_METHODS = {
  mpesa: "M-Pesa",
  bank: "Bank transfer",
  usdt: "USDT",
  other: "Other",
} as const;

export const recordPayoutSchema = z.object({
  sellerId: uuidSchema,
  // What the administrator saw when deciding. The database refuses if it changed.
  expectedCents: z.coerce.number({ error: "Reload the page" }).int().positive("Reload the page"),
  method: z.enum(["mpesa", "bank", "usdt", "other"], { error: "Choose how you paid" }),
  reference: z
    .string({ error: "Enter the transaction reference" })
    .trim()
    .min(3, "Enter the transaction reference")
    .max(200, "Use 200 characters or fewer"),
  note: z.string().trim().max(500, "Use 500 characters or fewer").optional(),
});
