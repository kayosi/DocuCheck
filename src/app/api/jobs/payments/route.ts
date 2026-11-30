import { createHash, timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { runPaymentCheck } from "@/features/payments/verification.server";

// Called by a scheduler about once a minute so that payments are confirmed
// without anyone watching. Send "Authorization: Bearer <CRON_SECRET>".
// GET and POST behave the same, because schedulers differ.

const MIN_SECRET_LENGTH = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();

const reply = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

async function run(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (secret.length < MIN_SECRET_LENGTH) {
    return reply({ error: "Scheduled jobs are not configured." }, 503);
  }
  const given = request.headers.get("authorization") ?? "";
  // Compared as digests: equal length, and no hint from timing.
  if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    return reply({ error: "Not authorised." }, 401);
  }

  const summary = await runPaymentCheck();
  if (!summary) return reply({ error: "The payment check did not run." }, 500);
  const outcomes: Record<string, number> = {};
  for (const outcome of Object.values(summary.outcomes)) {
    outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  }
  // Counts only: no identifiers leave through this route. A failing status
  // lets the scheduler raise an alert.
  return reply(
    {
      mode: summary.mode,
      pending: summary.pending,
      sync: summary.sync,
      records: summary.records,
      errors: summary.errors,
      outcomes,
    },
    summary.sync === "failed" || summary.errors > 0 ? 502 : 200,
  );
}

export const GET = run;
export const POST = run;
