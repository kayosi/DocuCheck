import "server-only";

/**
 * Phone sign-in needs an SMS provider configured in Supabase. It stays off until
 * the operator has done that and sets PHONE_AUTH_ENABLED=true.
 */
export function phoneAuthEnabled(): boolean {
  return process.env.PHONE_AUTH_ENABLED === "true";
}
