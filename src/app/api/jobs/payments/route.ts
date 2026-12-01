import { type NextRequest } from "next/server";

import { runPaymentCheck } from "@/features/payments/verification.server";
import { jobReply as reply, refuseUnlessScheduler } from "@/lib/cron";

// Called by a scheduler about once a minute so that payments are confirmed
// without anyone watching. Send "Authorization: Bearer <CRON_SECRET>".
// GET and POST behave the same, because schedulers differ.

async function run(request: NextRequest) {
  const refusal = refuseUnlessScheduler(request);
  if (refusal) return refusal;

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
