import { z } from "zod";

import { parseKesToCents } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

// Homework help rules shared by the browser and the server. The database
// applies the same limits.

export const HOMEWORK_BUCKET = "homework";
export const MAX_HOMEWORK_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_NOTES = 4000;
export const MAX_MESSAGE = 2000;
export const RETENTION_DAYS = 30;
export const CURRENCIES = ["KES", "USDT"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const STATUS_LABEL: Record<string, string> = {
  open: "Negotiating",
  agreed: "Price agreed, waiting for payment",
  paid: "Paid",
  closed: "Closed",
};

/** "150", "1,250" or "99.50" into cents, or null. Same reading for KES and USDT. */
export const parseAmountToCents = parseKesToCents;

export function formatAmount(cents: number, currency: string): string {
  const value = (cents / 100).toLocaleString("en-KE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency} ${value}`;
}

export const createHomeworkSchema = z.object({
  requestId: uuidSchema,
  uploadId: uuidSchema.nullable(),
  notes: z.string().max(MAX_NOTES, `Use ${MAX_NOTES} characters or fewer`),
  dueAt: z.iso.datetime({ offset: true, error: "Choose a deadline" }),
  amount: z.string().max(20),
  currency: z.enum(CURRENCIES, { error: "Choose KES or USDT" }),
});

export const messageSchema = z.object({
  id: uuidSchema,
  body: z.string().trim().min(1, "Write a message").max(MAX_MESSAGE, `Use ${MAX_MESSAGE} characters or fewer`),
});

export const offerSchema = z.object({
  id: uuidSchema,
  amount: z.string().max(20),
});

export const paySchema = z.object({
  id: uuidSchema,
  method: z.string().trim().min(2, "Say how you paid").max(40),
  reference: z
    .string()
    .trim()
    .min(4, "Enter the transaction or order ID")
    .max(100)
    .regex(/^\S+$/, "The ID cannot contain spaces"),
  note: z.string().trim().max(500).optional(),
});
