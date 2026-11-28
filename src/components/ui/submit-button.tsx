"use client";

import { useFormStatus } from "react-dom";

import { Button } from "./button";

import type { ComponentProps } from "react";

type SubmitButtonProps = Omit<ComponentProps<typeof Button>, "type"> & { pendingLabel: string };

/** A submit button that shows progress and blocks double submission. */
export function SubmitButton({ children, pendingLabel, disabled, ...props }: SubmitButtonProps) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending || disabled} aria-live="polite" {...props}>
      {pending ? pendingLabel : children}
    </Button>
  );
}
