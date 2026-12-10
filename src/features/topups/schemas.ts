import { z } from "zod";

import { transactionIdSchema } from "@/features/payments/schemas";
import { parseNairobiDateTime } from "@/lib/dates";
import { uuidSchema } from "@/lib/validation";

const AMOUNT_MESSAGE = "Enter the amount you sent, for example 2.32";
const decimalAmount = z
  .string({ error: AMOUNT_MESSAGE })
  .trim()
  .regex(/^\d{1,9}(\.\d{1,8})?$/, AMOUNT_MESSAGE)
  .refine((value) => Number(value) > 0, AMOUNT_MESSAGE);

const reason = (message = "Give a reason of at least 5 characters") =>
  z.string({ error: message }).trim().min(5, message).max(500, "Use 500 characters or fewer");

const currency = z.enum(["KES", "USDT"], { error: "Choose the currency you sent" });

export const requestTopupSchema = z.object({
  requestId: uuidSchema,
  currency,
  amount: decimalAmount,
  transactionId: transactionIdSchema,
  payerNote: z.string().trim().max(300, "Use 300 characters or fewer").default(""),
});

export const fulfilTopupSchema = z.object({ topupId: uuidSchema, note: reason() });
export const rejectTopupSchema = z.object({ topupId: uuidSchema, reason: reason() });

const TIME_MESSAGE = "Enter the date and time shown in the payment account";
export const receiptTopupSchema = z.object({
  topupId: uuidSchema,
  currency,
  amount: decimalAmount,
  receiver: z
    .string({ error: "Enter the account that received it" })
    .trim()
    .min(3, "Enter the account that received it")
    .max(200, "Use 200 characters or fewer"),
  paidAt: z.string({ error: TIME_MESSAGE }).transform((raw, context) => {
    const instant = parseNairobiDateTime(raw);
    if (instant) return instant;
    context.addIssue({ code: "custom", message: TIME_MESSAGE });
    return z.NEVER;
  }),
  note: reason(),
});
