import "server-only";

import { backend } from "@/lib/backend";

/**
 * Phone sign-in needs an SMS provider configured in Supabase. It stays off until
 * the operator has done that and sets PHONE_AUTH_ENABLED=true.
 */
export function phoneAuthEnabled(): boolean {
  // Firebase phone sign-in is not built yet (it needs a browser reCAPTCHA step).
  if (backend() === "firebase") return false;
  return process.env.PHONE_AUTH_ENABLED === "true";
}
