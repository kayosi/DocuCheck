import { logger } from "@/lib/logger";

import { dueDeadlines, processOrderDeadline, type Deps } from "./engine";
import { processReviewEnd } from "./reports";

export const SWEEP_BATCH = 200;

export type Summary = { due: number; outcomes: Record<string, number>; errors: number };

/**
 * Applies every deadline that has passed. Each order is its own transaction, so
 * one failure does not hold back the rest, and running it twice changes nothing.
 */
export async function sweepDeadlines(deps: Deps): Promise<Summary> {
  const due = await dueDeadlines(deps, SWEEP_BATCH);
  const summary: Summary = { due: due.length, outcomes: {}, errors: 0 };
  for (const orderId of due) {
    try {
      const order = await deps.store.get(`orders/${orderId}`);
      const outcome = order?.status === "delivered" ? await processReviewEnd(deps, orderId) : await processOrderDeadline(deps, orderId);
      summary.outcomes[outcome] = (summary.outcomes[outcome] ?? 0) + 1;
    } catch (error) {
      summary.errors += 1;
      logger.error("Deadline processing failed", { orderId, error });
    }
  }
  return summary;
}
