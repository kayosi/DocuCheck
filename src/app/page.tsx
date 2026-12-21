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
    title: "A checker books it",
    detail: "One approved checker at a time works on your document.",
  },
  {
    title: "Download your reports",
    detail: "Delivery needs every report your check includes.",
  },
];

const PROMISES = [
  {
    title: "Private by default",
    detail: "Your file is stored privately and shared only with the checker on your order.",
  },
  {
    title: "Pay first, then it is released",
    detail: "No checker sees your document until payment is confirmed.",
  },
  {
    title: "Clear deadlines",
    detail: "If nobody delivers in time, the order is cancelled and you get full website credit.",
  },
];

export default function HomePage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="bg-brand text-white">
        <div className="mx-auto w-full max-w-5xl px-4 sm:px-6">
          <header className="flex items-center justify-between gap-2 py-3">
            <Brand tone="light" />
            <Link
              href="/login"
              className={buttonStyles({ variant: "outline-light", size: "sm" })}
            >
              Sign in
            </Link>
          </header>

          <section className="py-14 sm:py-20">
            <h1 className="max-w-2xl text-4xl leading-tight font-semibold sm:text-5xl">
              Document checks, done by approved checkers
            </h1>
            <p className="mt-5 max-w-xl text-lg text-white/85">
              Academic Tools Hub connects you with independent checkers who prepare AI and
              similarity reports. Your file stays private from upload to delivery.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Link href="/register" className={buttonStyles({ variant: "accent" })}>
                Create an account
              </Link>
              <Link href="/login" className={buttonStyles({ variant: "outline-light" })}>
                Sign in
              </Link>
            </div>
          </section>
        </div>
      </div>

      <main id="content" className="mx-auto w-full max-w-5xl flex-1 px-4 py-12 sm:px-6 sm:py-16">
        <section aria-labelledby="how-heading">
          <h2 id="how-heading" className="text-2xl font-semibold text-brand">
            How it works
          </h2>
          <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((step, index) => (
              <li
                key={step.title}
                className="rounded-surface border border-line bg-surface p-5"
              >
                <span
                  aria-hidden
                  className="grid size-8 place-items-center rounded-full bg-gold font-bold text-brand"
                >
                  {index + 1}
                </span>
                <h3 className="mt-3 font-semibold">{step.title}</h3>
                <p className="mt-1 text-sm text-ink-muted">{step.detail}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="promise-heading" className="mt-14">
          <h2 id="promise-heading" className="text-2xl font-semibold text-brand">
            What you can count on
          </h2>
          <ul className="mt-6 grid gap-6 sm:grid-cols-3">
            {PROMISES.map((item) => (
              <li key={item.title} className="border-t-2 border-gold pt-4">
                <h3 className="font-semibold">{item.title}</h3>
                <p className="mt-1 text-sm text-ink-muted">{item.detail}</p>
              </li>
            ))}
          </ul>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto w-full max-w-5xl space-y-2 px-4 py-5 text-sm text-ink-muted sm:px-6">
          <p>AI detection results are indicators. They are not proof of who wrote a document.</p>
          <LegalLinks />
        </div>
      </footer>
    </div>
  );
}
