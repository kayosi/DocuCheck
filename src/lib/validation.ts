import { z } from "zod";

export const uuidSchema = z.uuid({ error: "Invalid identifier" });

export const emailSchema = z
  .string({ error: "Enter your email address" })
  .trim()
  .toLowerCase()
  .max(254, "That email address is too long")
  .pipe(z.email({ error: "Enter a valid email address" }));

export const fullNameSchema = z
  .string({ error: "Enter your full name" })
  .trim()
  .min(2, "Enter your full name")
  .max(120, "Use 120 characters or fewer");

/**
 * Optional phone number. Accepts international format (+254712345678) and local
 * Kenyan format (0712 345 678). Stored in international format, or null.
 */
export const optionalPhoneSchema = z
  .string()
  .trim()
  .max(30, "That phone number is too long")
  .optional()
  .transform((raw, context) => {
    const compact = (raw ?? "").replace(/[\s()-]/g, "");
    if (compact === "") return null;
    const international = /^0[17]\d{8}$/.test(compact) ? `+254${compact.slice(1)}` : compact;
    if (!/^\+[1-9]\d{7,14}$/.test(international)) {
      context.addIssue({
        code: "custom",
        message: "Enter a number like 0712 345 678 or +254712345678",
      });
      return z.NEVER;
    }
    return international;
  });

/** String fields of a form. Files and framework-internal fields are ignored. */
export function formValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string" && !key.startsWith("$")) values[key] = value;
  }
  return values;
}

export type FieldErrors = Partial<Record<string, string[]>>;

export type Parsed<T> = { ok: true; data: T } | { ok: false; fieldErrors: FieldErrors };

export function validate<Schema extends z.ZodType>(
  schema: Schema,
  input: unknown,
): Parsed<z.output<Schema>> {
  const result = schema.safeParse(input);
  if (result.success) return { ok: true, data: result.data };
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join(".") || "form";
    (fieldErrors[key] ??= []).push(issue.message);
  }
  return { ok: false, fieldErrors };
}
