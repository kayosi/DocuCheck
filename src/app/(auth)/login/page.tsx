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
  const { next, error } = await searchParams;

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
