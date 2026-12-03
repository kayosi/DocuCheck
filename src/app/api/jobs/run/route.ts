import { type NextRequest } from "next/server";

import { runAllJobs } from "@/features/jobs/run.server";
import { jobReply, refuseUnlessScheduler } from "@/lib/cron";
import { logger } from "@/lib/logger";

// The one route a scheduler needs to call, about once a minute: deadlines,
// payment checks, pay-later reminders and suspension, new-file and deadline
// notices, the daily summary, and sending queued email and Telegram messages.
// Send "Authorization: Bearer <CRON_SECRET>". GET and POST behave the same.
// Safe to call more often, or from two schedulers: a job already running is skipped.

export const maxDuration = 60;

async function run(request: NextRequest) {
  const refusal = refuseUnlessScheduler(request);
  if (refusal) return refusal;
  try {
    const summary = await runAllJobs();
    // Counts only. A failing status lets the scheduler alert.
    return jobReply(summary, summary.failed > 0 ? 502 : 200);
  } catch (error) {
    logger.error("Scheduled jobs did not run", { error });
    return jobReply({ error: "The scheduled jobs did not run." }, 500);
  }
}

export const GET = run;
export const POST = run;
