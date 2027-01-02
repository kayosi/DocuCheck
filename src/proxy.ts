import { NextResponse,type NextRequest } from "next/server";

import { isProtectedPath } from "@/features/auth/roles";
import { logger } from "@/lib/logger";

/**
 * First line of defence only: refreshes sessions and turns signed-out visitors
 * away early. Pages, actions and the database enforce authorisation themselves.
 */
export async function proxy(request: NextRequest) {
  let session: { isSignedIn: boolean; response: NextResponse };
  try {
    // Only look for the session cookie here. Pages and actions verify it with the
    // Admin SDK, which cannot run in this lightweight layer.
    session = { isSignedIn: request.cookies.has("__session"), response: NextResponse.next() };
  } catch (error) {
    logger.error("Session check failed", { error });
    // Fail closed: nothing protected is served when the check cannot run.
    return new NextResponse("The service is temporarily unavailable.", {
      status: 503,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const { pathname, search } = request.nextUrl;
  if (!session.isSignedIn && isProtectedPath(pathname)) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    loginUrl.searchParams.set("next", `${pathname}${search}`);
    const redirect = NextResponse.redirect(loginUrl);
    for (const cookie of session.response.cookies.getAll()) redirect.cookies.set(cookie);
    return redirect;
  }

  return session.response;
}

export const config = {
  matcher: [
    "/buyer/:path*",
    "/seller/:path*",
    "/admin/:path*",
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
    "/account-suspended",
    "/auth/:path*",
  ],
};
