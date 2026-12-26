import "server-only";

import { cookies } from "next/headers";

import { AppError } from "@/lib/errors";

import { adminAuth, store } from "./admin";
import { roleFromClaims, type Role } from "./roles";

// Sign-in happens in the browser with the Firebase client SDK (email and password,
// or a phone code). The browser then sends the short-lived ID token to the server,
// which exchanges it for a session cookie. Pages and server actions read only that
// cookie. "__session" is the one cookie name Firebase's hosting layer reliably
// forwards to the app.

export const SESSION_COOKIE = "__session";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
// The ID token must come from a sign-in in the last five minutes.
const MAX_SIGN_IN_AGE_S = 5 * 60;

export type Viewer = { uid: string; role: Role; email: string | null };

/** Exchanges a fresh ID token for a session cookie value. */
export async function createSessionCookie(idToken: string): Promise<string> {
  const auth = adminAuth();
  const decoded = await auth.verifyIdToken(idToken, true).catch(() => null);
  if (!decoded || Date.now() / 1000 - decoded.auth_time > MAX_SIGN_IN_AGE_S) {
    throw new AppError("UNAUTHENTICATED", "Sign in again to continue.");
  }
  return auth.createSessionCookie(idToken, { expiresIn: SESSION_MS });
}

export const sessionCookieOptions = {
  name: SESSION_COOKIE,
  httpOnly: true,
  secure: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: SESSION_MS / 1000,
};

export type Account = Viewer & {
  status: "active" | "suspended";
  fullName: string;
  phone: string | null;
};

/**
 * The signed-in account, suspended ones included (so the site can show them the
 * suspension page), or null. The cookie is checked for revocation and the role in
 * it must match the profile.
 */
export async function currentAccount(): Promise<Account | null> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!value) return null;
  const decoded = await adminAuth()
    .verifySessionCookie(value, true)
    .catch(() => null);
  const role = roleFromClaims(decoded);
  if (!decoded || !role) return null;
  const profile = await store().get(`users/${decoded.uid}`);
  if (!profile || profile.role !== role) return null;
  return {
    uid: decoded.uid,
    role,
    email: decoded.email ?? null,
    status: profile.status === "active" ? "active" : "suspended",
    fullName: typeof profile.fullName === "string" ? profile.fullName : "",
    phone: typeof profile.phone === "string" ? profile.phone : null,
  };
}

/**
 * Who may act: like currentAccount, but a suspension takes effect at once, so a
 * suspended person is treated as signed out.
 */
export async function currentViewer(): Promise<Viewer | null> {
  const account = await currentAccount();
  if (!account || account.status !== "active") return null;
  return { uid: account.uid, role: account.role, email: account.email };
}

/** Throws unless the signed-in user has one of the roles. Call this on every protected action. */
export async function requireRole(...allowed: Role[]): Promise<Viewer> {
  const viewer = await currentViewer();
  if (!viewer) throw new AppError("UNAUTHENTICATED");
  if (!allowed.includes(viewer.role)) throw new AppError("FORBIDDEN");
  return viewer;
}
