import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { AuthCard, textLinkStyles } from "@/features/auth/components/auth-card";
import { SignInForm } from "@/features/auth/components/sign-in-form";
import { phoneAuthEnabled } from "@/features/auth/config";
import { safeRedirectPath } from "@/lib/safe-redirect";

import { redirectIfSignedIn } from "../redirect-if-signed-in";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  await redirectIfSignedIn();
  const { next, error, reset, confirmed } = await searchParams;

  return (
    <AuthCard
      title="Sign in"
      footer={
        <p>
          New to Academic Tools Hub?{" "}
          <Link href="/register" className={textLinkStyles}>
            Create an account
          </Link>
        </p>
      }
    >
      {reset === "1" || confirmed === "1" ? (
        <div className="mb-4">
          <Alert tone="success">
            {reset === "1"
              ? "Your password was changed. Sign in with the new one."
              : "Your email address is confirmed. You can sign in."}
          </Alert>
        </div>
      ) : null}
      {error === "link" ? (
        <div className="mb-4">
          <Alert tone="warning">
            That link has expired, was already used, or was opened in a different browser. If you
            were confirming your email, try signing in. Otherwise request a new link.
          </Alert>
        </div>
      ) : null}
      <SignInForm next={safeRedirectPath(next)} allowPhone={phoneAuthEnabled()} />
    </AuthCard>
  );
}
