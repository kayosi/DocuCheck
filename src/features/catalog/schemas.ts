import { z } from "zod";

import { uuidSchema } from "@/lib/validation";

import { REPORT_KINDS } from "./reports";

/** A stable identifier derived from the name. */
export function checkTypeCode(name: string): string {
  return name
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+/, "")
    .slice(0, 40)
    .replace(/_+$/, "");
}

const checkbox = z.literal("on").optional();

export const checkTypeSchema = z
  .object({
    name: z
      .string({ error: "Enter a name" })
      .trim()
      .min(2, "Enter a name of at least 2 characters")
      .max(80, "Use 80 characters or fewer")
      .refine((name) => checkTypeCode(name).length >= 2, "Include letters or numbers"),
    description: z.string().trim().max(500, "Use 500 characters or fewer").default(""),
    ai_report: checkbox,
    similarity_report: checkbox,
    screenshot: checkbox,
  })
  .transform((input, context) => {
    const required = REPORT_KINDS.filter((kind) => input[kind] === "on");
    if (required.length === 0) {
      context.addIssue({
        code: "custom",
        path: ["required"],
        message: "Choose at least one report the checker must upload",
      });
    }
    return {
      code: checkTypeCode(input.name),
      name: input.name,
      description: input.description,
      required,
    };
  });

export const checkTypeActiveSchema = z.object({
  serviceTypeId: uuidSchema,
  active: z.enum(["true", "false"]).transform((value) => value === "true"),
});
