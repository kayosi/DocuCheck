import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

export const submitReportsSchema = z.object({
  orderId: uuidSchema,
  note: z
    .string()
    .trim()
    .max(1000, "Use 1000 characters or fewer")
    .optional()
    .transform((value) => value || null),
});
