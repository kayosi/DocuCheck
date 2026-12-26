// Which backend the running site uses. Supabase stays the default until the
// final switch-over (docs/FIREBASE_MIGRATION_PLAN.md, phase 20). Set
// BACKEND=firebase to run on Firebase Auth and Firestore.

export type Backend = "supabase" | "firebase";

export function backend(env: Record<string, string | undefined> = process.env): Backend {
  const value = env.BACKEND?.trim().toLowerCase();
  if (!value || value === "supabase") return "supabase";
  if (value === "firebase") return "firebase";
  // A typo must not silently pick the wrong database.
  throw new Error(`BACKEND must be "supabase" or "firebase" (got "${value}").`);
}
