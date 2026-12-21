import { redirect } from "next/navigation";

import { SubmitButton } from "@/components/ui/submit-button";
import { signOutAction } from "@/features/auth/actions";
import { homePathFor } from "@/features/auth/roles";
import { getViewer } from "@/features/auth/session";

import type { Metadata } from "next";

export const metadata: Metadata = { title: "Account suspended" };

export default async function AccountSuspendedPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/login");
  if (viewer.status === "active") redirect(homePathFor(viewer.role));

  return (
    <main className="mx-auto max-w-lg px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold">Your account is suspended</h1>
      <p className="mt-2 text-ink-muted">
        You cannot use Academic Tools Hub while the suspension is in place. Contact the administrator if
        you think this is a mistake.
      </p>
      <form action={signOutAction} className="mt-6">
        <SubmitButton pendingLabel="Signing out">Sign out</SubmitButton>
      </form>
    </main>
  );
}
