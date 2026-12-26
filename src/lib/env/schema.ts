import { z } from "zod";

const httpUrl = z
  .url({ protocol: /^https?$/, error: "must be an http(s) URL" })
  .transform((value) => value.replace(/\/+$/, ""));

const required = z.string({ error: "is required" }).trim().min(1, "is required");

export const publicEnvSchema = z.object({
  NEXT_PUBLIC_APP_URL: httpUrl,
  NEXT_PUBLIC_SUPABASE_URL: httpUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: required.refine(
    (key) => !key.startsWith("sb_secret_"),
    "must be the publishable key, not the secret key",
  ),
});

export const serverEnvSchema = z.object({
  SUPABASE_SECRET_KEY: required.refine(
    (key) => !key.startsWith("sb_publishable_"),
    "must be the secret key, not the publishable key",
  ),
  AUTH_COOKIE_SECRET: required.min(32, "must be at least 32 characters"),
  // Keys for the AI provider behind the subscription services. Both are optional:
  // a service can only be switched on for a provider whose key is set.
  // Firebase (the move off Supabase). Optional until the app is switched over.
  FIREBASE_PROJECT_ID: z.string().trim().min(1).optional(),
  FIREBASE_STORAGE_BUCKET: z.string().trim().min(1).optional(),
  // Web API key of the Firebase project (Project settings > General). Not secret, but kept on the server.
  FIREBASE_WEB_API_KEY: z.string().trim().min(1).optional(),
  ANTHROPIC_API_KEY: z.string().trim().min(1).optional(),
  OPENAI_API_KEY: z.string().trim().min(1).optional(),
});

export const logLevelSchema = z.enum(["debug", "info", "warn", "error"]).catch("info");

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Validates environment values. Error messages name variables, never their values. */
export function parseEnv<Schema extends z.ZodType>(
  schema: Schema,
  source: Record<string, string | undefined>,
): z.output<Schema> {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}\nSee .env.example.`);
  }
  return result.data;
}
