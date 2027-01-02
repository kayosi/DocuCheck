import { redirect } from "next/navigation";

import { logger } from "@/lib/logger";

import type { NextRequest } from "next/server";

const FAILED = "/login?error=link";

/** Landing point for the links in account emails (confirm address, reset password). */
export async function GET(request: NextRequest) {
  return firebaseLink(request.nextUrl.searchParams);
}

/**
 * Firebase's emails link here when the action URL in the console's email templates is
 * set to this page: ?mode=verifyEmail|resetPassword&oobCode=... Nothing is trusted from
 * the link except the one-time code, which Firebase checks.
 */
async function firebaseLink(params: URLSearchParams): Promise<never> {
  const mode = params.get("mode");
  const code = params.get("oobCode") ?? "";
  if (!/^[A-Za-z0-9_-]{10,512}$/.test(code)) redirect(FAILED);
  if (mode === "resetPassword") redirect(`/reset-password?oobCode=${encodeURIComponent(code)}`);
  if (mode === "verifyEmail") {
    try {
      const [{ confirmEmail }, { accountDeps }] = await Promise.all([
        import("@/features/auth-firebase/accounts"),
        import("@/features/auth-firebase/service"),
      ]);
      await confirmEmail(accountDeps(), code);
    } catch (error) {
      logger.warn("Email confirmation link failed", { error });
      redirect(FAILED);
    }
    redirect("/login?confirmed=1");
  }
  redirect(FAILED);
}
