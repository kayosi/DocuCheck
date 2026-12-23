import "server-only";

import { createHash, randomBytes } from "node:crypto";

import { cookies } from "next/headers";

import { SUPPORT_COOKIE, SUPPORT_COOKIE_DAYS } from "./rules";

// A visitor is recognised by a random secret in an httpOnly cookie. Only its
// hash is stored, so reading the database never reveals a way into a chat.

const hash = (secret: string) => createHash("sha256").update(secret).digest("hex");
const looksValid = (secret: string | undefined): secret is string =>
  !!secret && /^[A-Za-z0-9_-]{43}$/.test(secret);

/** The hash for this visitor, or null if they have not started a chat. */
export async function currentVisitorHash(): Promise<string | null> {
  const secret = (await cookies()).get(SUPPORT_COOKIE)?.value;
  return looksValid(secret) ? hash(secret) : null;
}

/** The hash for this visitor, giving them a secret first if they have none. */
export async function ensureVisitorHash(): Promise<string> {
  const jar = await cookies();
  const existing = jar.get(SUPPORT_COOKIE)?.value;
  if (looksValid(existing)) return hash(existing);
  const secret = randomBytes(32).toString("base64url");
  jar.set(SUPPORT_COOKIE, secret, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SUPPORT_COOKIE_DAYS * 24 * 60 * 60,
  });
  return hash(secret);
}
