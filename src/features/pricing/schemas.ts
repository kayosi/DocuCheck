import { z } from "zod";

import { parseKesToCents } from "@/lib/money";
import { uuidSchema } from "@/lib/validation";

import { MAX_PRICE_CENTS, MIN_PRICE_CENTS, TURNAROUND_OPTIONS } from "./rules";

const AMOUNT_MESSAGE = "Enter an amount from KES 1 to KES 100,000, for example 300 or 99.50";
const RATE_MESSAGE = "Enter KES per USDT from 1 to 100,000, with up to 4 decimals";

export const priceSchema = z.object({
  serviceTypeId: z.uuid({ error: "Choose a check type" }),
  turnaroundMinutes: z.coerce
    .number({ error: "Choose a deadline" })
    .refine(
      (minutes) => (TURNAROUND_OPTIONS as readonly number[]).includes(minutes),
      "Choose a deadline",
    ),
  price: z
    .string({ error: AMOUNT_MESSAGE })
    .trim()
    .transform((raw, context) => {
      const cents = parseKesToCents(raw);
      if (cents !== null && cents >= MIN_PRICE_CENTS && cents <= MAX_PRICE_CENTS) return cents;
      context.addIssue({ code: "custom", message: AMOUNT_MESSAGE });
      return z.NEVER;
    }),
});

export const retirePriceSchema = z.object({ priceId: uuidSchema });

export const exchangeRateSchema = z.object({
  kesPerUsdt: z
    .string({ error: RATE_MESSAGE })
    .trim()
    .regex(/^\d{1,6}(\.\d{1,4})?$/, RATE_MESSAGE)
    .transform(Number)
    .refine((rate) => rate >= 1 && rate <= 100_000, RATE_MESSAGE),
});

export const paymentMethodSchema = z
  .object({
  currency: z.enum(["KES", "USDT"], { error: "Choose a currency" }),
  name: z
    .string({ error: "Name this payment method" })
    .trim()
    .min(2, "Name this payment method")
    .max(80, "Use 80 characters or fewer"),
  receiver: z
    .string({ error: "Enter where buyers send the money" })
    .trim()
    .min(3, "Enter where buyers send the money")
    .max(200, "Use 200 characters or fewer"),
  instructions: z.string().trim().max(1000, "Use 1000 characters or fewer").default(""),
  provider: z
    .enum(["manual", "binance_pay"], { error: "Choose how payments are checked" })
    .default("manual"),
})
  .superRefine((method, context) => {
    if (method.provider !== "binance_pay") return;
    if (method.currency !== "USDT") {
      context.addIssue({
        code: "custom",
        path: ["provider"],
        message: "Binance Pay checking is for USDT only",
      });
    }
    if (!/^\d{4,20}$/.test(method.receiver)) {
      context.addIssue({
        code: "custom",
        path: ["receiver"],
        message: "For Binance Pay, enter your Binance ID (digits only)",
      });
    }
  });

export const retirePaymentMethodSchema = z.object({ methodId: uuidSchema });
