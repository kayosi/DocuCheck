"use client";

import { useEffect } from "react";

import { Button } from "./button";

/** Shared body of the error boundaries. Never shows internal error details. */
export function ErrorView({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const digest =
    error instanceof Error && "digest" in error ? String(error.digest) : undefined;

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" className="mx-auto max-w-lg px-6 py-16 text-center">
      <h1 className="text-2xl font-semibold">This page did not load</h1>
      <p className="mt-2 text-ink-muted">
        Try again. If it keeps happening, contact support
        {digest ? ` and quote reference ${digest}` : ""}.
      </p>
      <Button className="mt-6" onClick={retry}>
        Try again
      </Button>
    </div>
  );
}
