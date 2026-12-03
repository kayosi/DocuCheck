import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

export const usePayLaterSchema = z.object({ orderId: uuidSchema });

export const setPayLaterSchema = z.object({
  buyerId: uuidSchema,
  action: z.enum(["approve", "revoke"], { error: "Choose approve or revoke" }),
  reason: z.string().trim().max(500, "Use 500 characters or fewer").optional(),
});
