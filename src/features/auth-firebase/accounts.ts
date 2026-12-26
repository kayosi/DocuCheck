// Account rules for Firebase sign-up and sign-in. Everything here talks to ports
// (the Firebase Authentication REST client, the Admin SDK, the Store), so the
// rules are tested with fakes and the real services are wired in service.ts.

import { AppError } from "@/lib/errors";
import { IdentityError, type IdentityClient } from "@/lib/firebase/identity";
import type { Role } from "@/lib/firebase/roles";
import { writeAudit } from "@/lib/store/audit";
import type { Store } from "@/lib/store/types";

export type AdminAuthPort = {
  setRole(uid: string, role: Role): Promise<void>;
  isEmailVerified(uid: string): Promise<boolean>;
  deleteUser(uid: string): Promise<void>;
};

export type AccountDeps = {
  identity: Pick<IdentityClient, "signUp" | "signIn" | "sendVerificationEmail" | "sendPasswordReset">;
  admin: AdminAuthPort;
  store: Store;
  now: () => Date;
};

export type SignInResult =
  | { kind: "signed_in"; idToken: string; uid: string; role: Role }
  | { kind: "suspended"; idToken: string; uid: string; role: Role }
  | { kind: "unverified" };

const BAD_LOGIN = "That email and password do not match an account.";

/** Creates a buyer account. The role is always "buyer"; nobody picks their own. */
export async function signUp(
  deps: AccountDeps,
  input: { fullName: string; email: string; password: string },
): Promise<void> {
  let created;
  try {
    created = await deps.identity.signUp(input.email, input.password);
  } catch (error) {
    // An existing address gets the same answer as a new one.
    if (error instanceof IdentityError && error.failure === "EMAIL_EXISTS") return;
    throw mapIdentityError(error);
  }

  const at = deps.now().toISOString();
  try {
    await deps.store.transaction(async (tx) => {
      tx.create(`users/${created.uid}`, {
        role: "buyer",
        status: "active",
        fullName: input.fullName,
        email: input.email,
        phone: null,
        createdAt: at,
        updatedAt: at,
      });
      writeAudit(tx, {
        actorId: created.uid,
        action: "auth.sign_up",
        entityType: "users",
        entityId: created.uid,
        at,
      });
    });
    await deps.admin.setRole(created.uid, "buyer");
  } catch (error) {
    // Never leave a sign-in that has no profile behind.
    await deps.admin.deleteUser(created.uid).catch(() => undefined);
    throw new AppError("INTERNAL", undefined, { cause: error });
  }
  await deps.identity.sendVerificationEmail(created.idToken).catch(() => undefined);
}

export async function signIn(
  deps: AccountDeps,
  input: { email: string; password: string },
): Promise<SignInResult> {
  let session;
  try {
    session = await deps.identity.signIn(input.email, input.password);
  } catch (error) {
    throw mapIdentityError(error);
  }

  const profile = await deps.store.get(`users/${session.uid}`);
  const role = profile?.role;
  if (!profile || (role !== "buyer" && role !== "seller" && role !== "admin")) {
    // A Firebase user with no profile is not an account of this site.
    throw new AppError("UNAUTHENTICATED", BAD_LOGIN);
  }
  if (profile.status !== "active") {
    return { kind: "suspended", idToken: session.idToken, uid: session.uid, role };
  }
  if (!(await deps.admin.isEmailVerified(session.uid))) {
    await deps.identity.sendVerificationEmail(session.idToken).catch(() => undefined);
    return { kind: "unverified" };
  }
  return { kind: "signed_in", idToken: session.idToken, uid: session.uid, role };
}

/** Always succeeds from the outside, so it cannot be used to find out who has an account. */
export async function requestPasswordReset(deps: AccountDeps, email: string): Promise<void> {
  try {
    await deps.identity.sendPasswordReset(email);
  } catch (error) {
    if (error instanceof IdentityError && error.failure === "TOO_MANY_ATTEMPTS") {
      throw new AppError("RATE_LIMITED");
    }
    // Unknown address, or any other failure: say nothing different.
  }
}

function mapIdentityError(error: unknown): AppError {
  if (!(error instanceof IdentityError)) return new AppError("UNAVAILABLE", undefined, { cause: error });
  switch (error.failure) {
    case "INVALID_CREDENTIALS":
      return new AppError("UNAUTHENTICATED", BAD_LOGIN);
    case "USER_DISABLED":
      return new AppError("FORBIDDEN", "This account has been disabled.");
    case "TOO_MANY_ATTEMPTS":
      return new AppError("RATE_LIMITED");
    case "WEAK_PASSWORD":
      return new AppError("VALIDATION", "Choose a stronger password.");
    case "INVALID_EMAIL":
      return new AppError("VALIDATION", "Enter a valid email address.");
    case "NOT_ALLOWED":
      return new AppError(
        "UNAVAILABLE",
        "Email sign-in is not switched on. Enable it in the Firebase console.",
        { cause: error },
      );
    default:
      return new AppError("UNAVAILABLE", undefined, { cause: error });
  }
}
