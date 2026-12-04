import Link from "next/link";

import { Brand } from "@/components/layout/brand";
import { buttonStyles } from "@/components/ui/button";
import { LegalLinks } from "@/features/legal/legal-page";

// The order of events is real, so the steps are numbered.
const STEPS = [
  {
    title: "Upload your document",
    detail: "Choose the type of check and the time you need it by.",
  },
  {
    title: "Pay for the order",
    detail: "Checkers can open your file only after payment, or approved pay later.",
  },
  {
    title: "An approved checker books it",
    detail: "One checker at a time works on your document.",
  },
  {
    title: "Download your reports",
    detail: "Delivery needs every report your check includes.",
  },
];

export default function HomePage() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 sm:px-6">
      <header className="flex items-center justify-between py-3">
        <Brand />
        <Link href="/login" className={buttonStyles({ variant: "ghost", size: "sm" })}>
          Sign in
        </Link>
      </header>

      <main className="grid flex-1 items-center gap-10 py-8 lg:grid-cols-2 lg:gap-16">
        <div>
          <h1 className="text-4xl leading-tight font-semibold sm:text-5xl">
            Document checks, done by approved checkers
          </h1>
          <p className="mt-5 max-w-xl text-lg text-ink-muted">
            DocuCheck connects you with independent checkers who prepare AI and similarity
            reports. Your file stays private from upload to delivery.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link href="/register" className={buttonStyles()}>
              Create an account
            </Link>
            <Link href="/login" className={buttonStyles({ variant: "secondary" })}>
              Sign in
            </Link>
          </div>
        </div>

        <section
          aria-labelledby="how-heading"
          className="rounded-surface border border-line bg-surface p-6 shadow-[6px_6px_0_var(--color-line)] sm:p-10"
        >
          <h2 id="how-heading" className="text-2xl font-semibold">
            <span className="marked">How an order moves</span>
          </h2>
          <ol className="mt-6">
            {STEPS.map((step, index) => (
              <li key={step.title} className="flex gap-4 border-t border-line py-4">
                <span aria-hidden className="w-5 shrink-0 font-serif text-xl text-brand">
                  {index + 1}
                </span>
                <div>
                  <h3 className="font-semibold">{step.title}</h3>
                  <p className="mt-0.5 text-sm text-ink-muted">{step.detail}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </main>

      <footer className="space-y-2 border-t border-line py-5 text-sm text-ink-muted">
        <p>AI detection results are indicators. They are not proof of who wrote a document.</p>
        <LegalLinks />
      </footer>
    </div>
  );
}
