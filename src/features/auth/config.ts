import "server-only";


/**
 * Phone sign-in is not built (it needs a browser reCAPTCHA step), so it is always off.
 */
export function phoneAuthEnabled(): boolean {
  // Firebase phone sign-in is not built yet (it needs a browser reCAPTCHA step).
   return false;
}
