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

// Plain starting points for people who do not know which check they need.
const STARTING_POINTS = [
  {
    need: "I want to know if my work looks copied.",
    note: "You are worried about matching text.",
    action: "Order a plagiarism check. The report shows which passages match other sources.",
  },
  {
    need: "I want to see if my work reads as AI-written.",
    note: "A teacher or a platform asked for it.",
    action: "Order an AI check. The result is an indicator, not proof of who wrote it.",
  },
  {
    need: "I need both reports.",
    note: "A submission asks for plagiarism and AI results.",
    action: "Order one of each, or a check that includes both if one is listed. You see the price before you pay.",
  },
  {
    need: "I need it by a certain time.",
    note: "A deadline is close.",
    action: "Pick your deadline when you order. Late orders are cancelled and credited in full.",
  },
  {
    need: "I am not sure yet.",
    note: "You have questions first.",
    action: "Start a live chat. You do not need an account.",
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
            <Brand tone="light" className="min-w-0" />
            <nav aria-label="Main" className="flex shrink-0 items-center gap-1 sm:gap-3">
              <Link
                href="/contact"
                className="hidden min-h-11 items-center px-2 text-sm font-semibold text-white/90 sm:inline-flex underline-offset-4 hover:underline"
              >
                Contact us
              </Link>
              <Link
                href="/login"
                className={buttonStyles({ variant: "outline-light", size: "sm" })}
              >
                Sign in
              </Link>
            </nav>
          </header>

          <section className="py-10 sm:py-16 lg:py-20">
            <h1 className="max-w-2xl text-[clamp(1.875rem,6vw,3rem)] leading-tight font-semibold">
              Document checks, done by approved checkers
            </h1>
            <p className="mt-4 max-w-xl text-base text-white/85 sm:mt-5 sm:text-lg">
              Academic Tools Hub connects you with independent checkers who prepare AI and
              similarity reports. Your file stays private from upload to delivery.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:mt-8 sm:flex-row [&>a]:w-full sm:[&>a]:w-auto">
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

        <section aria-labelledby="start-heading" className="mt-14">
          <div className="grid gap-8 lg:grid-cols-[1fr_1.2fr] lg:gap-12">
            <div>
              <h2 id="start-heading" className="text-2xl font-semibold text-brand">
                You do not need to know which check to pick
              </h2>
              <p className="mt-3 text-ink-muted">
                Most people start with a worry, not a product name. Tell us what you are facing and
                we will point you to the right check.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row [&>a]:w-full sm:[&>a]:w-auto">
                <Link href="/register" className={buttonStyles({ variant: "primary" })}>
                  Create an account
                </Link>
                <Link href="/contact" className={buttonStyles({ variant: "secondary" })}>
                  Chat with us
                </Link>
              </div>
            </div>
            <ul className="space-y-3">
              {STARTING_POINTS.map((point) => (
                <li key={point.need} className="rounded-surface border border-line bg-surface p-4">
                  <p className="font-semibold">{point.need}</p>
                  <p className="text-sm text-ink-muted">{point.note}</p>
                  <p className="mt-3 border-t border-line pt-3 text-sm">
                    <span className="font-semibold text-brand">What to do: </span>
                    {point.action}
                  </p>
                </li>
              ))}
            </ul>
          </div>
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
