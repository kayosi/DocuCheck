import "server-only";

import { cookies } from "next/headers";

import { serverEnv } from "@/lib/env/server";

import {
  createRecoveryToken,
  isValidRecoveryToken,
  RECOVERY_COOKIE,
  RECOVERY_TTL_SECONDS,
} from "./recovery-token";

export async function grantPasswordRecovery(userId: string) {
  const store = await cookies();
  store.set(RECOVERY_COOKIE, createRecoveryToken(userId, serverEnv().AUTH_COOKIE_SECRET), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: RECOVERY_TTL_SECONDS,
  });
}

export async function hasPasswordRecovery(userId: string): Promise<boolean> {
  const store = await cookies();
  return isValidRecoveryToken(
    store.get(RECOVERY_COOKIE)?.value,
    userId,
    serverEnv().AUTH_COOKIE_SECRET,
  );
}

export async function clearPasswordRecovery() {
  (await cookies()).delete(RECOVERY_COOKIE);
}
