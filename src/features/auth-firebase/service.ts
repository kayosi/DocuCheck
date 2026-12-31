import "server-only";

import { adminAuth, store } from "@/lib/firebase/admin";
import { createIdentityClient } from "@/lib/firebase/identity";
import { AppError } from "@/lib/errors";

import type { AccountDeps } from "./accounts";

/** The real services behind the account rules. */
export function accountDeps(): AccountDeps {
  const apiKey = process.env.FIREBASE_WEB_API_KEY;
  if (!apiKey) {
    throw new AppError("UNAVAILABLE", "Sign-in is not configured.", {
      cause: new Error("FIREBASE_WEB_API_KEY is not set"),
    });
  }
  const auth = adminAuth();
  return {
    identity: createIdentityClient({ apiKey, emulatorHost: process.env.FIREBASE_AUTH_EMULATOR_HOST }),
    admin: {
      setRole: (uid, role) => auth.setCustomUserClaims(uid, { role }),
      isEmailVerified: async (uid) => (await auth.getUser(uid)).emailVerified,
      deleteUser: (uid) => auth.deleteUser(uid),
      revokeSessions: (uid) => auth.revokeRefreshTokens(uid),
      createCustomToken: (uid) => auth.createCustomToken(uid),
      uidForEmail: async (email) => (await auth.getUserByEmail(email).catch(() => null))?.uid ?? null,
    },
    store: store(),
    now: () => new Date(),
  };
}
