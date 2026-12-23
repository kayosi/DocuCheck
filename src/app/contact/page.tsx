import Link from "next/link";

import { Brand } from "@/components/layout/brand";
import { buttonStyles } from "@/components/ui/button";
import { getViewer } from "@/features/auth/session";
import { LegalLinks } from "@/features/legal/legal-page";
import { SupportChat } from "@/features/support/components/support-chat";

import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Contact us",
  description: "Chat with the Academic Tools Hub team.",
};

export default async function ContactPage() {
  const viewer = await getViewer();
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between py-3">
        <Brand />
        <Link
          href={viewer ? "/buyer" : "/login"}
          className={buttonStyles({ variant: "ghost", size: "sm" })}
        >
          {viewer ? "My account" : "Sign in"}
        </Link>
      </header>
      <main id="content" className="flex-1 space-y-6 py-8">
        <div>
          <h1 className="text-3xl font-semibold">Contact us</h1>
          <p className="mt-2 text-ink-muted">
            Start a live chat below. You do not need an account. Keep this page open to see
            replies as they arrive, or come back on the same device and your chat will be here.
          </p>
        </div>
        <SupportChat defaultName={viewer?.fullName ?? ""} />
        <p className="text-sm text-ink-muted">
          Problem with an order you already placed? Sign in and use Get help on that order so the
          team can see it straight away.
        </p>
      </main>
      <footer className="border-t border-line py-5">
        <LegalLinks />
      </footer>
    </div>
  );
}
