import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { AuthCard, textLinkStyles } from "@/features/auth/components/auth-card";
import { ResetPasswordForm } from "@/features/auth/components/reset-password-form";
import { hasPasswordRecovery } from "@/features/auth/recovery";
import { requireActiveViewer } from "@/features/auth/session";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  const viewer = await requireActiveViewer();
  const allowed = await hasPasswordRecovery(viewer.id);

  return (
    <AuthCard title="Choose a new password">
      {allowed ? (
        <ResetPasswordForm />
      ) : (
        <>
          <Alert tone="warning">
            To change your password, open a fresh reset link from your email.
          </Alert>
          <p className="mt-4 text-sm">
            <Link href="/forgot-password" className={textLinkStyles}>
              Request a reset link
            </Link>
          </p>
        </>
      )}
    </AuthCard>
  );
}
