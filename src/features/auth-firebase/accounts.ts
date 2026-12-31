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
  /** Ends every session of the person (their refresh tokens stop working). */
  revokeSessions(uid: string): Promise<void>;
  createCustomToken(uid: string): Promise<string>;
  uidForEmail(email: string): Promise<string | null>;
};

export type AccountDeps = {
  identity: Pick<
    IdentityClient,
    | "signUp" | "signIn" | "sendVerificationEmail" | "sendPasswordReset"
    | "resetPassword" | "confirmEmail" | "changePassword" | "signInWithCustomToken"
  >;
  admin: AdminAuthPort;
  store: Store;
  now: () => Date;
  /** Waits; replaced in tests. */
  wait?: (ms: number) => Promise<void>;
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

const LINK_EXPIRED = "This link has expired or was already used. Request a new one.";

/** Finishes the link in a confirmation email. */
export async function confirmEmail(deps: AccountDeps, oobCode: string): Promise<void> {
  try {
    await deps.identity.confirmEmail(oobCode);
  } catch (error) {
    throw mapIdentityError(error);
  }
}

/**
 * Starts a fresh session for someone whose other sessions were just ended. Waits a
 * moment first: Firebase compares whole seconds, so a token made in the same second
 * as the revocation would be refused.
 */
async function freshSession(deps: AccountDeps, uid: string): Promise<string> {
  await (deps.wait ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms))))(1100);
  try {
    return (await deps.identity.signInWithCustomToken(await deps.admin.createCustomToken(uid))).idToken;
  } catch (error) {
    throw mapIdentityError(error);
  }
}

function auditPassword(deps: AccountDeps, uid: string, action: string) {
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    writeAudit(tx, { actorId: uid, action, entityType: "users", entityId: uid, at });
  });
}

/** Sets a new password from a reset link, and signs the person out everywhere. */
export async function resetPassword(deps: AccountDeps, input: { oobCode: string; password: string }): Promise<void> {
  let email: string;
  try {
    email = await deps.identity.resetPassword(input.oobCode, input.password);
  } catch (error) {
    throw mapIdentityError(error);
  }
  const uid = await deps.admin.uidForEmail(email);
  if (!uid) return;
  await deps.admin.revokeSessions(uid);
  await auditPassword(deps, uid, "auth.password_reset");
}

export type PasswordChange = { ok: true; idToken: string } | { ok: false; wrongCurrent: true };

/**
 * Changes the password of a signed-in person who proves the current one. Every other
 * device is signed out; the returned token starts a new session for this one.
 */
export async function changePassword(
  deps: AccountDeps, input: { uid: string; email: string; currentPassword: string; password: string },
): Promise<PasswordChange> {
  let session;
  try {
    session = await deps.identity.signIn(input.email, input.currentPassword);
  } catch (error) {
    if (error instanceof IdentityError && error.failure === "INVALID_CREDENTIALS") return { ok: false, wrongCurrent: true };
    throw mapIdentityError(error);
  }
  if (session.uid !== input.uid) throw new AppError("FORBIDDEN");
  try {
    await deps.identity.changePassword(session.idToken, input.password);
  } catch (error) {
    throw mapIdentityError(error);
  }
  await deps.admin.revokeSessions(input.uid);
  const idToken = await freshSession(deps, input.uid);
  await auditPassword(deps, input.uid, "auth.password_changed");
  return { ok: true, idToken };
}

/** Signs out every other device, keeping this one. Returns a token for this device's new session. */
export async function endOtherSessions(deps: AccountDeps, uid: string): Promise<string> {
  await deps.admin.revokeSessions(uid);
  const idToken = await freshSession(deps, uid);
  await auditPassword(deps, uid, "auth.other_sessions_ended");
  return idToken;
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
    case "INVALID_LINK":
      return new AppError("VALIDATION", LINK_EXPIRED);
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
