import { z } from "zod";

import { REFUND_METHODS, type RefundMethod } from "@/features/payments/rules";
import { transactionIdSchema } from "@/features/payments/schemas";
import { parseNairobiDateTime } from "@/lib/dates";
import { parseKesToCents } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

const note = (message = "Give a reason of at least 5 characters") =>
  z.string({ error: message }).trim().min(5, message).max(500, "Use 500 characters or fewer");

const AMOUNT_MESSAGE = "Enter the amount, for example 2.32";
/** A positive decimal kept as text, so the database reads it exactly. */
const decimalAmount = z
  .string({ error: AMOUNT_MESSAGE })
  .trim()
  .regex(/^\d{1,9}(\.\d{1,8})?$/, AMOUNT_MESSAGE)
  .refine((value) => Number(value) > 0, AMOUNT_MESSAGE);

const KES_MESSAGE = "Enter an amount from KES 0.01 to KES 100,000";
const kesCents = z
  .string({ error: KES_MESSAGE })
  .trim()
  .transform((raw, context) => {
    const cents = parseKesToCents(raw);
    if (cents !== null && cents > 0 && cents <= 10_000_000) return cents;
    context.addIssue({ code: "custom", message: KES_MESSAGE });
    return z.NEVER;
  });

const TIME_MESSAGE = "Enter the date and time shown in your account";
const paidAt = z.string({ error: TIME_MESSAGE }).transform((raw, context) => {
  const instant = parseNairobiDateTime(raw);
  if (instant) return instant;
  context.addIssue({ code: "custom", message: TIME_MESSAGE });
  return z.NEVER;
});

const receiver = z
  .string({ error: "Enter the account that received it" })
  .trim()
  .min(3, "Enter the account that received it")
  .max(200, "Use 200 characters or fewer");

const currency = z.enum(["KES", "USDT"], { error: "Choose the currency you received" });
const checkbox = z
  .string()
  .optional()
  .transform((value) => value === "on");

export const confirmFromRecordSchema = z.object({
  paymentId: uuidSchema,
  recordMismatch: checkbox,
});

export const confirmPaymentSchema = z
  .object({
    paymentId: uuidSchema,
    currency,
    amount: decimalAmount,
    receiverChoice: z.enum(["expected", "other"], {
      error: "Say which account received the money",
    }),
    expectedReceiver: z.string(),
    otherReceiver: z.string().trim().max(200).default(""),
    paidAt,
    recordMismatch: checkbox,
  })
  .superRefine((input, context) => {
    if (input.receiverChoice === "other" && input.otherReceiver.length < 3) {
      context.addIssue({
        code: "custom",
        path: ["otherReceiver"],
        message: "Enter the account that received it",
      });
    }
  });

export const rejectPaymentSchema = z.object({ paymentId: uuidSchema, reason: note() });
export const dismissMismatchSchema = z.object({ paymentId: uuidSchema, note: note() });

export const creditRecordSchema = z.object({
  recordId: uuidSchema,
  buyerId: uuidSchema,
  note: note(),
});

export const receiptSchema = z.object({
  buyerId: uuidSchema,
  transactionId: transactionIdSchema,
  currency,
  amount: decimalAmount,
  receiver,
  paidAt,
  note: note(),
});

export const adjustCreditSchema = z.object({
  buyerId: uuidSchema,
  requestId: uuidSchema,
  direction: z.enum(["add", "remove"], { error: "Choose to add or remove credit" }),
  amount: kesCents,
  note: note(),
});

export const cashRefundSchema = z.object({
  buyerId: uuidSchema,
  requestId: uuidSchema,
  amount: kesCents,
  method: z.enum(Object.keys(REFUND_METHODS) as [RefundMethod, ...RefundMethod[]], {
    error: "Choose how you sent the money",
  }),
  reference: z
    .string({ error: "Enter the transaction reference" })
    .trim()
    .min(3, "Enter the transaction reference")
    .max(200, "Use 200 characters or fewer"),
  note: note(),
});

export const adminCancelOrderSchema = z.object({ orderId: uuidSchema, reason: note() });
