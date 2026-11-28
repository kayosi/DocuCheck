import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Proof that the current browser arrived through a password reset link. Without
 * it, an unattended signed-in browser could be used to change the password.
 */
export const RECOVERY_COOKIE = "dc_recovery";
export const RECOVERY_TTL_SECONDS = 10 * 60;

function signature(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`password-recovery:${payload}`).digest();
}

export function createRecoveryToken(userId: string, secret: string, now = Date.now()): string {
  const expires = Math.floor(now / 1000) + RECOVERY_TTL_SECONDS;
  const payload = `${userId}.${expires}`;
  return `${payload}.${signature(payload, secret).toString("base64url")}`;
}

export function isValidRecoveryToken(
  token: string | undefined,
  userId: string,
  secret: string,
  now = Date.now(),
): boolean {
  const [tokenUser, expires, mac, ...extra] = token?.split(".") ?? [];
  if (!tokenUser || !expires || !mac || extra.length > 0) return false;
  const expected = signature(`${tokenUser}.${expires}`, secret);
  const provided = Buffer.from(mac, "base64url");
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;
  return tokenUser === userId && Number(expires) * 1000 > now;
}
