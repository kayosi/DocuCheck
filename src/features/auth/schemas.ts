import { z } from "zod";

import { emailSchema, fullNameSchema } from "@/lib/validation";

export const PASSWORD_MIN_LENGTH = 10;

/** Keep in step with the auth settings in supabase/config.jsonc. */
export const newPasswordSchema = z
  .string({ error: "Choose a password" })
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`)
  // The password hashing algorithm ignores anything beyond 72 bytes.
  .refine((value) => new TextEncoder().encode(value).length <= 72, "Use a shorter password")
  .refine(
    (value) => /[A-Za-z]/.test(value) && /\d/.test(value),
    "Include at least one letter and one number",
  );

export const signInSchema = z.object({
  email: emailSchema,
  password: z.string({ error: "Enter your password" }).min(1, "Enter your password").max(200),
  next: z.string().optional(),
});

export const signUpSchema = z.object({
  fullName: fullNameSchema,
  email: emailSchema,
  password: newPasswordSchema,
});

export const passwordResetRequestSchema = z.object({ email: emailSchema });

export const passwordUpdateSchema = z
  .object({ password: newPasswordSchema, confirmPassword: z.string() })
  .refine((value) => value.password === value.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords do not match",
  });
