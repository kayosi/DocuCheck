import "server-only";

import { adminAuth } from "@/lib/firebase/admin";

import type { AuthPort } from "./import";

/** The real Firebase Authentication side of the import. Supabase passwords are bcrypt hashes. */
export function firebaseAuthPort(): AuthPort {
  const auth = adminAuth();
  return {
    async existing(uids) {
      const found = new Set<string>();
      for (let i = 0; i < uids.length; i += 100) {
        const result = await auth.getUsers(uids.slice(i, i + 100).map((uid) => ({ uid })));
        result.users.forEach((u) => found.add(u.uid));
      }
      return found;
    },
    async emailTaken(email, uid) {
      const user = await auth.getUserByEmail(email).catch(() => null);
      return !!user && user.uid !== uid;
    },
    async importBatch(users) {
      const result = await auth.importUsers(
        users.map((u) => ({
          uid: u.uid,
          email: u.email ?? undefined,
          emailVerified: u.emailVerified,
          phoneNumber: u.phone ?? undefined,
          displayName: u.displayName || undefined,
          disabled: u.disabled,
          customClaims: { role: u.role },
          ...(u.passwordHash ? { passwordHash: Buffer.from(u.passwordHash) } : {}),
        })),
        { hash: { algorithm: "BCRYPT" } },
      );
      return { failed: result.errors.map((e) => ({ uid: users[e.index]!.uid, reason: e.error.message })) };
    },
  };
}
