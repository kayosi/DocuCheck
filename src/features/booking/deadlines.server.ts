import "server-only";

import { backend } from "@/lib/backend";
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
  if (backend() === "firebase") {
    try {
      const [{ sweepDeadlines }, { orderDeps }] = await Promise.all([
        import("@/features/orders-firebase/sweep"),
        import("@/features/orders-firebase/runtime"),
      ]);
      return await sweepDeadlines(orderDeps());
    } catch (error) {
      logger.error("Deadline check did not run", { error });
      return null;
    }
  }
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
    // Payment trouble nobody has reported becomes a case for the administrator.
    try {
      unwrap("raise payment cases", await admin.rpc("raise_payment_cases"));
    } catch (error) {
      logger.error("Payment case check failed", { error });
    }
    if (summary.errors > 0) await reportFault("job:deadlines", "Some orders could not be processed at their deadline.");
    return summary;
  } catch (error) {
    logger.error("Deadline check did not run", { error });
    await reportFault("job:deadlines", "The deadline check could not run.");
    return null;
  }
}

/**
 * Tells the administrator about a fault the server cannot fix itself. The
 * database raises the same fault once an hour at most. Never carries details
 * from the failed request.
 */
export async function reportFault(key: string, summary: string): Promise<void> {
  if (backend() === "firebase") {
    logger.error("System fault", { key, summary });
    try {
      const [{ recordSystemFault }, { orderDeps }] = await Promise.all([import("@/features/orders-firebase/claims"), import("@/features/orders-firebase/runtime")]);
      await recordSystemFault(orderDeps(), key.toLowerCase().replace(/[^a-z0-9:_.-]/g, "-").slice(0, 100), summary);
    } catch (error) {
      logger.error("Could not record a system fault", { error });
    }
    return;
  }
  try {
    unwrap(
      "record system fault",
      await createSupabaseAdminClient().rpc("record_system_fault", {
        p_key: key,
        p_summary: summary,
      }),
    );
  } catch (error) {
    logger.error("Could not record a system fault", { error });
  }
}

/** The scheduled run, which also records that the scheduler is working. */
export async function runScheduledDeadlines() {
  const summary = await runDeadlineSweep();
  if (!summary) return null;
  if (backend() === "firebase") {
    const { orderDeps } = await import("@/features/orders-firebase/runtime");
    await orderDeps().store.transaction(async (tx) =>
      tx.set("jobRuns/deadlines", { ranAt: new Date().toISOString(), failures: summary.errors }),
    );
    return summary;
  }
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
