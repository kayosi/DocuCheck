export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "UNAVAILABLE"
  | "INTERNAL";

const DEFAULT_MESSAGES: Record<ErrorCode, string> = {
  UNAUTHENTICATED: "Sign in to continue.",
  FORBIDDEN: "You do not have permission to do that.",
  NOT_FOUND: "We could not find what you asked for.",
  VALIDATION: "Check the highlighted fields and try again.",
  CONFLICT: "That change is no longer possible. Refresh the page and try again.",
  RATE_LIMITED: "Too many attempts. Wait a few minutes and try again.",
  UNAVAILABLE: "The service is temporarily unavailable. Try again shortly.",
  INTERNAL: "Something went wrong on our side. Try again.",
};

/** An expected failure. `publicMessage` is safe to show; `cause` is only logged. */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly publicMessage: string;

  constructor(code: ErrorCode, publicMessage?: string, options?: { cause?: unknown }) {
    super(publicMessage ?? DEFAULT_MESSAGES[code], options);
    this.name = "AppError";
    this.code = code;
    this.publicMessage = publicMessage ?? DEFAULT_MESSAGES[code];
  }
}

export function publicMessageFor(error: unknown): string {
  return error instanceof AppError ? error.publicMessage : DEFAULT_MESSAGES.INTERNAL;
}

type DatabaseFailure = { code?: string; message?: string };

const OWN_CODES: Partial<Record<string, ErrorCode>> = {
  DC403: "FORBIDDEN",
  DC404: "NOT_FOUND",
  DC409: "CONFLICT",
  DC422: "VALIDATION",
  DC429: "RATE_LIMITED",
};

/** Converts a PostgreSQL / PostgREST failure into an AppError without leaking details. */
export function fromDatabaseError(operation: string, error: DatabaseFailure): AppError {
  const cause = new Error(`${operation}: ${error.code ?? "?"} ${error.message ?? ""}`.trim());
  // Raised deliberately by our own database functions with a message for users.
  const own = error.code ? OWN_CODES[error.code] : undefined;
  if (own) return new AppError(own, error.message, { cause });
  switch (error.code) {
    case "23505": // unique_violation
    case "23514": // check_violation
    case "23001": // restrict_violation
    case "23503": // foreign_key_violation
      return new AppError("CONFLICT", undefined, { cause });
    case "42501": // insufficient_privilege
      return new AppError("FORBIDDEN", undefined, { cause });
    case "PGRST116": // no rows
      return new AppError("NOT_FOUND", undefined, { cause });
    default:
      return new AppError("INTERNAL", undefined, { cause });
  }
}

type QueryResult = { data: unknown; error: DatabaseFailure | null };

/** Returns query data, or throws a safe error. */
export function unwrap<Result extends QueryResult>(
  operation: string,
  result: Result,
): Extract<Result, { error: null }>["data"] {
  if (result.error) throw fromDatabaseError(operation, result.error);
  return result.data as Extract<Result, { error: null }>["data"];
}

/** Returns an exact row count from a `head: true` query, or throws a safe error. */
export function unwrapCount(
  operation: string,
  result: { count: number | null; error: DatabaseFailure | null },
): number {
  if (result.error || result.count === null) {
    throw fromDatabaseError(operation, result.error ?? {});
  }
  return result.count;
}
