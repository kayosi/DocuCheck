import type { FieldErrors } from "./validation";

/** What a form's server action returns. Safe to send to the browser. */
export type ActionState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: FieldErrors;
  /** Submitted values to refill the form. Never include passwords. */
  values?: Record<string, string>;
  /** A phone number that has been sent a one-time code. */
  awaitingCode?: string;
};

export const idleState: ActionState = { status: "idle" };
