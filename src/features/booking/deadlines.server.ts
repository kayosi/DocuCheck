import "server-only";

import { logger } from "@/lib/logger";

/** The most orders one run works through. The rest wait for the next run. */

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

/**
 * Tells the administrator about a fault the server cannot fix itself. The
 * database raises the same fault once an hour at most. Never carries details
 * from the failed request.
 */
export async function reportFault(key: string, summary: string): Promise<void> {
  logger.error("System fault", { key, summary });
  try {
    const [{ recordSystemFault }, { orderDeps }] = await Promise.all([import("@/features/orders-firebase/claims"), import("@/features/orders-firebase/runtime")]);
    await recordSystemFault(orderDeps(), key.toLowerCase().replace(/[^a-z0-9:_.-]/g, "-").slice(0, 100), summary);
  } catch (error) {
    logger.error("Could not record a system fault", { error });
  }
  return;
}

/** The scheduled run, which also records that the scheduler is working. */
export async function runScheduledDeadlines() {
  const summary = await runDeadlineSweep();
  if (!summary) return null;
  const { orderDeps } = await import("@/features/orders-firebase/runtime");
  await orderDeps().store.transaction(async (tx) =>
    tx.set("jobRuns/deadlines", { ranAt: new Date().toISOString(), failures: summary.errors }),
  );
  return summary;
}
