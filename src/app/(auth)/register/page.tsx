import Link from "next/link";

import { AuthCard, textLinkStyles } from "@/features/auth/components/auth-card";
import { SignUpForm } from "@/features/auth/components/sign-up-form";
import { phoneAuthEnabled } from "@/features/auth/config";

import { redirectIfSignedIn } from "../redirect-if-signed-in";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Create an account" };

export default async function RegisterPage() {
  await redirectIfSignedIn();

  return (
    <AuthCard
      title="Create an account"
      description="Every new account starts as a buyer account."
      footer={
        <p>
          Already have an account?{" "}
          <Link href="/login" className={textLinkStyles}>
            Sign in
          </Link>
        </p>
      }
    >
      <SignUpForm allowPhone={phoneAuthEnabled()} />
      <p className="mt-4 text-sm text-ink-muted">
        By creating an account you agree to the{" "}
        <Link href="/terms" className={textLinkStyles}>
          terms of service
        </Link>
        ,{" "}
        <Link href="/privacy" className={textLinkStyles}>
          privacy policy
        </Link>{" "}
        and{" "}
        <Link href="/refunds" className={textLinkStyles}>
          refund policy
        </Link>
        .
      </p>
    </AuthCard>
  );
}
