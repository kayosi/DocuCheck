import "server-only";

import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { runOutbox } from "@/features/outbox/send.server";
import { logger } from "@/lib/logger";

import { runJobs,type JobDefinition,type RunSummary } from "./runner";

// The names are the ones the administrator's health page expects.
export const JOB_NAMES = ["deadlines", "unpaid_orders", "payments", "pay_later", "new_files", "daily_summary", "outbox", "housekeeping", "retention", "ai_chats"] as const;

/** Every scheduled job once. Called by the scheduler about once a minute. */
export async function runAllJobs(): Promise<RunSummary> {
  const [scheduler, runtime, payLater, payments, aiCore, homeworkCore, supportCore] = await Promise.all([
    import("../orders-firebase/scheduler"),
    import("../orders-firebase/runtime"),
    import("../orders-firebase/pay-later"),
    import("@/features/payments/verification.server"),
    import("../ai-firebase/core"),
    import("../homework-firebase/core"),
    import("../support-firebase/core"),
  ]);
  const deps = runtime.orderDeps();
  const jobs: JobDefinition[] = [
    {
      name: "deadlines",
      run: async () => {
        const result = await runDeadlineSweep();
        if (!result) throw new Error("The deadline sweep did not run");
        return { summary: { due: result.due, errors: result.errors }, failures: result.errors };
      },
    },
    { name: "unpaid_orders", run: async () => ({ summary: { cancelled: await scheduler.cancelUnpaidOrders(deps) }, failures: 0 }) },
    {
      name: "payments",
      run: async () => {
        const result = await payments.runPaymentCheck();
        if (!result) throw new Error("The payment check did not run");
        return { summary: { pending: result.pending, errors: result.errors }, failures: result.errors };
      },
    },
    { name: "pay_later", run: async () => ({ summary: { ...(await payLater.processPaymentDues(deps)) }, failures: 0 }) },
    {
      // Last, so it also sends what the jobs above have just queued.
      name: "outbox",
      run: async () => {
        const result = await runOutbox();
        return { summary: { sent: result.sent, failed: result.failed }, failures: result.failed };
      },
    },
    { name: "housekeeping", run: async () => ({ summary: { ...(await scheduler.housekeeping(deps)) }, failures: 0 }) },
    {
      name: "homework_support",
      run: async () => {
        const homework = await homeworkCore.clearExpiredHomework(runtime.reportDeps());
        const chats = await supportCore.purgeSupportChats(deps);
        return { summary: { homework: homework.cleared, chats }, failures: homework.failed };
      },
    },
    {
      name: "ai_chats",
      run: async () => {
        const reminders = await aiCore.sendSubscriptionExpiryReminders(deps);
        const purged = await aiCore.purgeExpiredAiChats(deps);
        return { summary: { reminders, messages: purged.messages, conversations: purged.conversations, freed: purged.stale }, failures: 0 };
      },
    },
  ];
  const summary = await runJobs(jobs, {
    claim: (job, leaseSeconds) => scheduler.claimJob(deps, job, leaseSeconds),
    record: (result) => scheduler.recordJobResult(deps, result),
  });
  if (summary.failed > 0) {
    logger.warn("Some scheduled jobs failed", { failed: summary.jobs.filter((job) => job.status === "failed").map((job) => job.job) });
  }
  return summary;
}
