import "server-only";

import { unstable_rethrow } from "next/navigation";

import type { ActionState } from "./action-state";
import { AppError, publicMessageFor } from "./errors";
import { logger } from "./logger";
import { formValues, validate } from "./validation";

import type { z } from "zod";

const NEVER_ECHO = /password/i;

type FormActionOptions<Schema extends z.ZodType> = {
  name: string;
  schema: Schema;
  formData: FormData;
  /** Runs with validated input. Authorisation checks belong inside. */
  handler: (input: z.output<Schema>) => Promise<ActionState>;
};

/** What an action called directly from a component returns. */
export type ActionResult<T> = { ok: true; data: T } | { ok: false; message: string };

/** The same error handling for actions that return data instead of form state. */
export async function runDataAction<T>(
  name: string,
  run: () => Promise<T>,
): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await run() };
  } catch (error) {
    unstable_rethrow(error);
    const expected = error instanceof AppError && error.code !== "INTERNAL";
    logger[expected ? "warn" : "error"](`Action failed: ${name}`, { error });
    return { ok: false, message: publicMessageFor(error) };
  }
}

/** Shared validation and error handling for form server actions. */
export async function runFormAction<Schema extends z.ZodType>({
  name,
  schema,
  formData,
  handler,
}: FormActionOptions<Schema>): Promise<ActionState> {
  const submitted = formValues(formData);
  const values = Object.fromEntries(
    Object.entries(submitted).filter(([key]) => !NEVER_ECHO.test(key)),
  );

  const parsed = validate(schema, submitted);
  if (!parsed.ok) {
    return {
      status: "error",
      message: "Check the highlighted fields and try again.",
      fieldErrors: parsed.fieldErrors,
      values,
    };
  }

  try {
    const state = await handler(parsed.data);
    return state.status === "error" ? { values, ...state } : state;
  } catch (error) {
    // redirect() and notFound() work by throwing; let Next.js handle them.
    unstable_rethrow(error);
    const expected = error instanceof AppError && error.code !== "INTERNAL";
    logger[expected ? "warn" : "error"](`Action failed: ${name}`, { error });
    return { status: "error", message: publicMessageFor(error), values };
  }
}
