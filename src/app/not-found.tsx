import Link from "next/link";

import { buttonStyles } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto max-w-lg px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold">Page not found</h1>
      <p className="mt-2 text-ink-muted">The address may be wrong, or the page may have moved.</p>
      <Link href="/" className={buttonStyles({ className: "mt-6" })}>
        Go to the home page
      </Link>
    </main>
  );
}
