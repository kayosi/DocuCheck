import { type NextRequest } from "next/server";

import { runScheduledDeadlines } from "@/features/booking/deadlines.server";
import { jobReply, refuseUnlessScheduler } from "@/lib/cron";

// Called by a scheduler about once a minute so that late jobs are taken back and
// undelivered orders are cancelled without anyone watching. Send
// "Authorization: Bearer <CRON_SECRET>". GET and POST behave the same.

async function run(request: NextRequest) {
  const refusal = refuseUnlessScheduler(request);
  if (refusal) return refusal;

  const summary = await runScheduledDeadlines();
  if (!summary) return jobReply({ error: "The deadline check did not run." }, 500);
  // Counts only. A failing status lets the scheduler raise an alert.
  return jobReply(summary, summary.errors > 0 ? 502 : 200);
}

export const GET = run;
export const POST = run;
