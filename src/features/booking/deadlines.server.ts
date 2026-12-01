import "server-only";

import { unwrap } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/** The most orders one run works through. The rest wait for the next run. */
const BATCH = 200;

export type DeadlineSummary = {
  due: number;
  outcomes: Record<string, number>;
  errors: number;
};

/**
 * Applies every deadline that has passed: takes back late jobs, suspends
 * repeatedly late checkers, and cancels undelivered orders. Each order is its
 * own transaction, so one failure does not hold back the rest. Safe to run at
 * any time and from several servers at once. Null if it could not run.
 */
export async function runDeadlineSweep(): Promise<DeadlineSummary | null> {
  try {
    const admin = createSupabaseAdminClient();
    const due = unwrap(
      "list due deadlines",
      await admin.rpc("due_deadlines", { p_limit: BATCH }),
    );
    const summary: DeadlineSummary = { due: due.length, outcomes: {}, errors: 0 };
    for (const orderId of due) {
      try {
        const outcome = unwrap(
          "process order deadline",
          await admin.rpc("process_order_deadline", { p_order_id: orderId }),
        );
        summary.outcomes[outcome] = (summary.outcomes[outcome] ?? 0) + 1;
      } catch (error) {
        summary.errors += 1;
        logger.error("Deadline processing failed", { orderId, error });
      }
    }
    return summary;
  } catch (error) {
    logger.error("Deadline check did not run", { error });
    return null;
  }
}

/** The scheduled run, which also records that the scheduler is working. */
export async function runScheduledDeadlines() {
  const summary = await runDeadlineSweep();
  if (!summary) return null;
  try {
    unwrap(
      "record deadline run",
      await createSupabaseAdminClient().rpc("record_job_run", {
        p_job: "deadlines",
        p_failures: summary.errors,
      }),
    );
  } catch (error) {
    logger.error("Could not record the deadline run", { error });
  }
  return summary;
}
