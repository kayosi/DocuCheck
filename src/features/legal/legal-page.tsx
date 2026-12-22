import Link from "next/link";

import { Brand } from "@/components/layout/brand";
import { buttonStyles } from "@/components/ui/button";

import type { ReactNode } from "react";

/** Who runs the site, from configuration, so the pages never name a wrong party. */
export function operator() {
  return {
    name: process.env.SITE_OPERATOR_NAME?.trim() || "the operator of this site",
  };
}

/** Points to the Contact us page. No personal address is printed on the site. */
export function ContactLine() {
  return (
    <Link className="font-semibold underline" href="/contact">
      the Contact us page
    </Link>
  );
}

export function LegalLinks({ className }: { className?: string }) {
  return (
    <nav aria-label="Policies" className={className}>
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        <li>
          <Link href="/terms" className="inline-block py-1 underline">
            Terms of service
          </Link>
        </li>
        <li>
          <Link href="/privacy" className="inline-block py-1 underline">
            Privacy policy
          </Link>
        </li>
        <li>
          <Link href="/refunds" className="inline-block py-1 underline">
            Refund policy
          </Link>
        </li>
        <li>
          <Link href="/contact" className="inline-block py-1 underline">
            Contact us
          </Link>
        </li>
      </ul>
    </nav>
  );
}

export function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between py-3">
        <Brand />
        <Link href="/login" className={buttonStyles({ variant: "ghost", size: "sm" })}>
          Sign in
        </Link>
      </header>
      <main id="content" className="flex-1 space-y-5 py-8 leading-relaxed [&_h2]:mt-8 [&_h2]:text-xl [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-6">
        <h1 className="text-3xl font-semibold">{title}</h1>
        <p className="text-sm text-ink-muted">Last updated {updated}.</p>
        {children}
      </main>
      <footer className="border-t border-line py-5">
        <LegalLinks />
      </footer>
    </div>
  );
}
