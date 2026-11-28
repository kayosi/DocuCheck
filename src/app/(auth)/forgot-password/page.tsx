import Link from "next/link";
import { connection } from "next/server";

import { AuthCard, textLinkStyles } from "@/features/auth/components/auth-card";
import { ForgotPasswordForm } from "@/features/auth/components/forgot-password-form";
import { phoneAuthEnabled } from "@/features/auth/config";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Reset your password" };

export default async function ForgotPasswordPage() {
  // Read the setting for each request, not once at build time.
  await connection();
  const allowPhone = phoneAuthEnabled();

  return (
    <AuthCard
      title="Reset your password"
      description={
        allowPhone
          ? "We will email you a link, or text a code to your phone."
          : "We will email you a link to choose a new one."
      }
      footer={
        <Link href="/login" className={textLinkStyles}>
          Back to sign in
        </Link>
      }
    >
      <ForgotPasswordForm allowPhone={allowPhone} />
    </AuthCard>
  );
}
