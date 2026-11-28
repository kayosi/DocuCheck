/**
 * Session cookies are only used by server code, so scripts in the browser are
 * not allowed to read them.
 */
export function sessionCookieOptions() {
  return {
    path: "/",
    sameSite: "lax" as const,
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
  };
}
