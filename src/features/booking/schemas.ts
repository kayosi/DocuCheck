import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

import { MIN_DELIVERY_MINUTES } from "./rules";

const note = z
  .string({ error: "Give a reason of at least 5 characters" })
  .trim()
  .min(5, "Give a reason of at least 5 characters")
  .max(500, "Use 500 characters or fewer");

const TIME_MESSAGE = "Choose when you will upload";

// The earnings are never submitted: only which rate the checker saw.
export const bookJobSchema = z.object({
  orderId: uuidSchema,
  rateId: uuidSchema,
  minutes: z.coerce
    .number({ error: TIME_MESSAGE })
    .int(TIME_MESSAGE)
    .min(MIN_DELIVERY_MINUTES, TIME_MESSAGE)
    .max(10080, TIME_MESSAGE),
});

export const setBookingSchema = z.object({
  open: z.enum(["true", "false"], { error: "Choose whether booking is open" }),
});

export const releaseOrderSchema = z.object({ orderId: uuidSchema, note });

export const documentScanSchema = z.object({
  orderId: uuidSchema,
  documentId: uuidSchema,
  result: z.enum(["clean", "infected"], { error: "Choose the result of your scan" }),
  note,
});
