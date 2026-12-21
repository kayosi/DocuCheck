"use client";

import "./globals.css";

import { ErrorView } from "@/components/ui/error-view";

/** Replaces the whole page when the root layout itself fails. */
export default function GlobalError(props: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body>
        <title>Something went wrong | Academic Tools Hub</title>
        <ErrorView {...props} />
      </body>
    </html>
  );
}
