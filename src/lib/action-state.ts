import type { FieldErrors } from "./validation";

/** What a form's server action returns. Safe to send to the browser. */
export type ActionState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: FieldErrors;
  /** Submitted values to refill the form. Never include passwords. */
  values?: Record<string, string>;
};

export const idleState: ActionState = { status: "idle" };
