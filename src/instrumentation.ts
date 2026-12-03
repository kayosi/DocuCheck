// Runs once when the server starts. Reports unexpected server errors to the
// administrator as a system fault, without any detail from the request.

export async function register() {}

export async function onRequestError(error: unknown, request: { path: string }) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // A route pattern only, never a query string, user, or message.
  const route = request.path.split("?")[0]!.replace(/[0-9a-f-]{36}/g, "id").slice(0, 60);
  const key = `web:${route.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`.slice(0, 90);
  if (key.length < 5) return;
  try {
    const { reportFault } = await import("@/features/booking/deadlines.server");
    await reportFault(
      key,
      `An unexpected error occurred on ${route}. Check the server log${error instanceof Error ? "" : ""}.`,
    );
  } catch {
    // Reporting must never cause a second failure.
  }
}
