import { describe, expect, it } from "vitest";

import {
  createRecoveryToken,
  isValidRecoveryToken,
  RECOVERY_TTL_SECONDS,
} from "@/features/auth/recovery-token";

const SECRET = "test-only-secret-of-sufficient-length-123";
const NOW = 1_800_000_000_000;

describe("password recovery token", () => {
  const token = createRecoveryToken("user-1", SECRET, NOW);

  it("is valid for the same user before it expires", () => {
    expect(isValidRecoveryToken(token, "user-1", SECRET, NOW + 1000)).toBe(true);
  });

  it("expires", () => {
    const later = NOW + (RECOVERY_TTL_SECONDS + 1) * 1000;
    expect(isValidRecoveryToken(token, "user-1", SECRET, later)).toBe(false);
  });

  it("is bound to the user and the secret", () => {
    expect(isValidRecoveryToken(token, "user-2", SECRET, NOW)).toBe(false);
    expect(isValidRecoveryToken(token, "user-1", `${SECRET}x`, NOW)).toBe(false);
  });

  it("rejects tampering and malformed input", () => {
    const [user, expires, mac] = token.split(".");
    const extended = `${user}.${Number(expires) + 9999}.${mac}`;
    for (const bad of [extended, `${token}.x`, "a.b.c", "", undefined]) {
      expect(isValidRecoveryToken(bad, "user-1", SECRET, NOW)).toBe(false);
    }
  });
});
