import { redirect } from "next/navigation";

import { grantPasswordRecovery } from "@/features/auth/recovery";
import { landingPathFor } from "@/features/auth/roles";
import { backend } from "@/lib/backend";
import { logger } from "@/lib/logger";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import type { EmailOtpType } from "@supabase/supabase-js";
import type { Route } from "next";
import type { NextRequest } from "next/server";

const OTP_TYPES: readonly string[] = [
  "signup",
  "invite",
  "magiclink",
  "recovery",
  "email_change",
  "email",
] satisfies EmailOtpType[];

const FAILED = "/login?error=link";

/**
 * Landing point for links in authentication emails. Supports both Supabase's
 * default links (?code=) and token hash email templates (?token_hash=&type=).
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  if (backend() === "firebase") return firebaseLink(params);
  const code = params.get("code");
  const tokenHash = params.get("token_hash");
  const type = params.get("type");
  const next = safeRedirectPath(params.get("next"));

  const supabase = await createSupabaseServerClient();
  let result;
  if (tokenHash && type && OTP_TYPES.includes(type)) {
    result = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: type as EmailOtpType });
  } else if (code) {
    result = await supabase.auth.exchangeCodeForSession(code);
  } else {
    redirect(FAILED);
  }

  const user = result.data.user;
  if (result.error || !user) {
    logger.warn("Email link verification failed", { code: result.error?.code });
    redirect(FAILED);
  }

  if (type === "recovery" || next === "/reset-password") {
    await grantPasswordRecovery(user.id);
    redirect("/reset-password");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", user.id)
    .maybeSingle();
  redirect(profile ? (landingPathFor(profile.role, next) as Route) : "/login");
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
