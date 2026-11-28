import { z } from "zod";

import { fullNameSchema, optionalPhoneSchema } from "@/lib/validation";

export const profileSchema = z.object({
  fullName: fullNameSchema,
  phone: optionalPhoneSchema,
});
