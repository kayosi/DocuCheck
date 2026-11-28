"use client";

import { useFormStatus } from "react-dom";

import { Button } from "./button";

import type { ComponentProps } from "react";

type SubmitButtonProps = Omit<ComponentProps<typeof Button>, "type"> & { pendingLabel: string };

/**
 * A submit button that shows progress and blocks double submission. In a form
 * with several named buttons, only the pressed one shows its pending label.
 */
export function SubmitButton({ children, pendingLabel, disabled, ...props }: SubmitButtonProps) {
  const { pending, data } = useFormStatus();
  const pressed = !props.name || data?.get(props.name) === props.value;
  return (
    <Button type="submit" disabled={pending || disabled} aria-live="polite" {...props}>
      {pending && pressed ? pendingLabel : children}
    </Button>
  );
}
