import { z } from "zod";

import { emailSchema, fullNameSchema, normalisePhone, phoneSchema } from "@/lib/validation";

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

const existingPassword = (message: string) =>
  z.string({ error: message }).min(1, message).max(200);

/** What someone signs in with. */
export type Identifier = { email: string } | { phone: string };

export function identifierSchema(allowPhone: boolean) {
  const message = allowPhone
    ? "Enter a valid email address or phone number"
    : "Enter a valid email address";
  return z
    .string({ error: message })
    .trim()
    .min(1, message)
    .max(254, "That is too long")
    .transform((raw, context): Identifier => {
      const email = emailSchema.safeParse(raw);
      if (email.success) return { email: email.data };
      const phone = allowPhone ? normalisePhone(raw) : null;
      if (phone) return { phone };
      context.addIssue({ code: "custom", message });
      return z.NEVER;
    });
}

export function signInSchema(allowPhone: boolean) {
  return z.object({
    identifier: identifierSchema(allowPhone),
    password: existingPassword("Enter your password"),
    next: z.string().optional(),
  });
}

export function signUpSchema(allowPhone: boolean) {
  return z.object({
    fullName: fullNameSchema,
    identifier: identifierSchema(allowPhone),
    password: newPasswordSchema,
  });
}

export function passwordResetRequestSchema(allowPhone: boolean) {
  return z.object({ identifier: identifierSchema(allowPhone) });
}

export const phoneCodeSchema = z.object({
  phone: phoneSchema,
  code: z
    .string({ error: "Enter the code" })
    .transform((value) => value.replace(/\s/g, ""))
    .pipe(z.string().regex(/^\d{6,10}$/, "Enter the numbers in the text message")),
  purpose: z.enum(["signup", "recovery"]),
});

const passwordsMatch = {
  path: ["confirmPassword"],
  message: "The passwords do not match",
};

export const passwordUpdateSchema = z
  .object({ password: newPasswordSchema, confirmPassword: z.string() })
  .refine((value) => value.password === value.confirmPassword, passwordsMatch);

export const passwordChangeSchema = z
  .object({
    currentPassword: existingPassword("Enter your current password"),
    password: newPasswordSchema,
    confirmPassword: z.string(),
  })
  .refine((value) => value.password === value.confirmPassword, passwordsMatch)
  .refine((value) => value.password !== value.currentPassword, {
    path: ["password"],
    message: "Choose a password that differs from your current one",
  });
