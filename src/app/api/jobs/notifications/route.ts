import { type NextRequest } from "next/server";

import { runOutbox } from "@/features/outbox/send.server";
import { jobReply, refuseUnlessScheduler } from "@/lib/cron";
import { logger } from "@/lib/logger";

// Called by a scheduler about once a minute: sends queued email and Telegram
// messages. Send "Authorization: Bearer <CRON_SECRET>". GET and POST behave the same.

async function run(request: NextRequest) {
  const refusal = refuseUnlessScheduler(request);
  if (refusal) return refusal;
  try {
    const summary = await runOutbox();
    // Counts and variable names only. A failing status lets the scheduler alert.
    return jobReply(summary, summary.failed > 0 ? 502 : 200);
  } catch (error) {
    logger.error("Notification job failed", { error });
    return jobReply({ error: "The notification job did not run." }, 500);
  }
}

export const GET = run;
export const POST = run;
