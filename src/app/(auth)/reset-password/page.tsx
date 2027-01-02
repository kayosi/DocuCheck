import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { AuthCard,textLinkStyles } from "@/features/auth/components/auth-card";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  // The emailed link carries a one-time code, so no sign-in is needed.
  const code = (await searchParams).oobCode;
  const oobCode = typeof code === "string" && /^[A-Za-z0-9_-]{10,512}$/.test(code) ? code : null;
  return (
    <AuthCard title="Choose a new password">
      {oobCode ? (
        <ResetPasswordForm oobCode={oobCode} />
      ) : (
        <>
          <Alert tone="warning">This reset link is not valid. Request a new one.</Alert>
          <p className="mt-4 text-sm">
            <Link href="/forgot-password" className={textLinkStyles}>
              Request a password reset
            </Link>
          </p>
        </>
      )}
    </AuthCard>
  );
}
