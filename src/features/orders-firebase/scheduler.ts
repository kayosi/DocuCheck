// The scheduled jobs on Firestore. Each job holds a lease so that two servers do not
// run it at once, leaves a heartbeat the health page reads, and records a failed run
// (counts and fixed words only: never a name, address, message or error text).
//
// Jobs on Firebase: deadlines, unpaid_orders, payments, pay_later, outbox, housekeeping.
// Not ported yet: new-file announcements, the daily summary, file retention, AI chats.

import { newId } from "@/lib/store/keys";
import type { Store } from "@/lib/store/types";

import { ms, notify, prepareCancel, ref, type Deps } from "./engine";

const DAY = 86_400_000;
export const LEASE_SECONDS = 240;
const UNPAID_BATCH = 200;

/** True if this server now holds the job. A lease runs out by itself if the server dies. */
export async function claimJob(deps: Deps, job: string, leaseSeconds = LEASE_SECONDS): Promise<boolean> {
  return deps.store.transaction(async (tx) => {
    const now = deps.now().getTime();
    const lease = await tx.get(`jobLeases/${job}`);
    if (lease && ms(lease.until) > now) return false;
    tx.set(`jobLeases/${job}`, { until: new Date(now + leaseSeconds * 1000).toISOString(), startedAt: new Date(now).toISOString() });
    return true;
  });
}

export async function recordJobResult(
  deps: Deps, input: { job: string; ok: boolean; durationMs: number; summary: Record<string, number>; error: string | null },
): Promise<void> {
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    tx.set(`jobRuns/${input.job}`, { ranAt: at, failures: input.ok ? 0 : 1 });
    tx.set(`jobLeases/${input.job}`, { until: at, startedAt: at });
    tx.create(`jobRunLog/${newId()}`, { job: input.job, ok: input.ok, finishedAt: at, durationMs: input.durationMs, summary: input.summary, error: input.error?.slice(0, 300) ?? null });
  });
}

/**
 * An order nobody paid for, past the buyer's deadline, is cancelled. Nothing is
 * credited unless something was received, and the unpaid charge is voided. A payment
 * that was submitted and is still being checked is left alone until it is decided.
 */
export async function cancelUnpaidOrders(deps: Deps): Promise<number> {
  const now = deps.now().toISOString();
  const late = await deps.store.query({ collection: "orders", where: [["status", "awaiting_payment"]], orderBy: ["buyerDeadlineAt", "asc"], limit: UNPAID_BATCH });
  let cancelled = 0;
  for (const found of late.filter((o) => (o.data.buyerDeadlineAt as string) <= now)) {
    const orderId = found.path.split("/")[1]!;
    const done = await deps.store.transaction(async (tx) => {
      const at = deps.now().toISOString();
      const order = await tx.get(`orders/${orderId}`);
      if (!order || order.status !== "awaiting_payment" || ms(order.buyerDeadlineAt) > ms(at)) return false;
      const pending = await tx.query({ collection: "payments", where: [["orderId", orderId], ["status", "pending"]], limit: 1 });
      if (pending.length > 0) return false;
      const cancel = await prepareCancel(tx, orderId, order, "Payment was not received before the deadline", at, null, { releaseActiveAssignment: false });
      cancel.apply();
      notify(tx, order.buyerId as string, "order.cancelled", `${ref(order.orderNumber)} was cancelled`,
        "Payment was not received before the deadline. Nothing was charged. If you paid, contact the administrator with your transaction ID.", `order-unpaid-cancelled:${orderId}`, at);
      return true;
    });
    if (done) cancelled += 1;
  }
  return cancelled;
}

/** Old run records, expired link codes, and notifications long since dealt with. */
export async function housekeeping(deps: Deps): Promise<{ runs: number; codes: number; notices: number }> {
  const now = deps.now().getTime();
  const [runs, codes, notices] = await Promise.all([
    deps.store.query({ collection: "jobRunLog", orderBy: ["finishedAt", "asc"], limit: 200 }),
    deps.store.query({ collection: "telegramCodes", orderBy: ["expiresAt", "asc"], limit: 100 }),
    deps.store.query({ collection: "notifications", where: [["dispatch", "sent"]], orderBy: ["at", "asc"], limit: 200 }),
  ]);
  const old = runs.filter((r) => now - ms(r.data.finishedAt) > 7 * DAY);
  const expired = codes.filter((c) => ms(c.data.expiresAt) < now);
  const stale = notices.filter((n) => now - ms(n.data.at) > 90 * DAY && n.data.readAt);
  const doomed = [...old, ...expired, ...stale].map((d) => d.path);
  for (let i = 0; i < doomed.length; i += 100) {
    await deps.store.transaction(async (tx) => {
      for (const path of doomed.slice(i, i + 100)) tx.delete(path);
    });
  }
  return { runs: old.length, codes: expired.length, notices: stale.length };
}

export async function lastRun(store: Store, job: string): Promise<{ ranAt: string; failures: number } | null> {
  const run = await store.get(`jobRuns/${job}`);
  return run ? { ranAt: run.ranAt as string, failures: run.failures as number } : null;
}
