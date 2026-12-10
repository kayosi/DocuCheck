import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

export const usePayLaterSchema = z.object({ orderId: uuidSchema });

export const setPayLaterSchema = z.object({
  buyerId: uuidSchema,
  action: z.enum(["approve", "revoke"], { error: "Choose approve or revoke" }),
  reason: z.string().trim().max(500, "Use 500 characters or fewer").optional(),
});

export const declinePayLaterSchema = z.object({
  buyerId: uuidSchema,
  reason: z
    .string({ error: "Give a reason of at least 5 characters" })
    .trim()
    .min(5, "Give a reason of at least 5 characters")
    .max(500, "Use 500 characters or fewer"),
});

export const requestPayLaterSchema = z.object({});
