import "server-only";

import { runDeadlineSweep } from "@/features/booking/deadlines.server";
import { DOCUMENT_BUCKET } from "@/features/documents/rules";
import { HOMEWORK_BUCKET } from "@/features/homework/rules";
import { runOutbox } from "@/features/outbox/send.server";
import { backend } from "@/lib/backend";
import { runPaymentCheck } from "@/features/payments/verification.server";
import { unwrap } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { parseRetentionDays } from "./retention";
import { runJobs, type JobDefinition, type RunSummary } from "./runner";

// The names are the ones the administrator's health page expects.
export const JOB_NAMES = ["deadlines", "unpaid_orders", "payments", "pay_later", "new_files", "daily_summary", "outbox", "housekeeping", "retention", "ai_chats"] as const;

function definitions(): JobDefinition[] {
  const admin = createSupabaseAdminClient();
  return [
    {
      // Late uploads, cancellations with credit, completion, suspension rules.
      name: "deadlines",
      run: async () => {
        const result = await runDeadlineSweep();
        if (!result) throw new Error("The deadline sweep did not run");
        return {
          summary: { due: result.due, errors: result.errors },
          failures: result.errors,
        };
      },
    },
    {
      // Orders nobody paid for, past the buyer's deadline: cancelled, nothing owed.
      name: "unpaid_orders",
      run: async () => {
        const cancelled = unwrap("cancel unpaid orders", await admin.rpc("cancel_unpaid_orders"));
        return { summary: { cancelled }, failures: 0 };
      },
    },
    {
      // Confirms submitted payments against the provider's records.
      name: "payments",
      run: async () => {
        const result = await runPaymentCheck();
        if (!result) throw new Error("The payment check did not run");
        return {
          summary: { pending: result.pending, errors: result.errors },
          failures: result.errors,
        };
      },
    },
    {
      // Reminders fifteen minutes before payment is due, and overdue suspension.
      name: "pay_later",
      run: async () => {
        const result = unwrap("process payment dues", await admin.rpc("process_payment_dues"));
        const counts = result as Record<string, number>;
        return {
          summary: {
            reminded: counts.reminded ?? 0,
            overdue: counts.overdue ?? 0,
            suspended: counts.suspended ?? 0,
          },
          failures: 0,
        };
      },
    },
    {
      name: "new_files",
      run: async () => {
        const announced = unwrap("announce files", await admin.rpc("announce_available_orders"));
        const warned = unwrap("warn deadlines", await admin.rpc("notify_deadlines_near"));
        return { summary: { announced, warned }, failures: 0 };
      },
    },
    {
      name: "daily_summary",
      run: async () => {
        const outcome = unwrap("daily summary", await admin.rpc("send_daily_summary"));
        return { summary: { sent: outcome === "sent" ? 1 : 0 }, failures: 0 };
      },
    },
    {
      // Last, so it also sends what the jobs above have just queued.
      name: "outbox",
      run: async () => {
        const result = await runOutbox();
        return {
          summary: { sent: result.sent, failed: result.failed },
          failures: result.failed,
        };
      },
    },
    {
      // Buyers' AI chats: every message is deleted 24 hours after it was written, and
      // a message the provider never answered stops holding a place in the plan.
      // Also reminds buyers whose plan ends within three days.
      name: "ai_chats",
      run: async () => {
        const result = unwrap("purge ai chats", await admin.rpc("purge_expired_ai_chats"));
        const counts = result as Record<string, number>;
        const reminded = unwrap(
          "send subscription reminders",
          await admin.rpc("send_subscription_expiry_reminders"),
        );
        return {
          summary: {
            reminders: reminded,
            messages: counts.messages ?? 0,
            conversations: counts.conversations ?? 0,
            freed: counts.stale ?? 0,
          },
          failures: 0,
        };
      },
    },
    {
      // Removes stored files of finished orders after the configured days.
      name: "retention",
      run: async () => {
        const config = parseRetentionDays(process.env.DOCUMENT_RETENTION_DAYS);
        if ("error" in config) throw new Error(config.error);
        if (config.days === 0) return { summary: { removed: 0 }, failures: 0 };
        const due = unwrap(
          "list expired files",
          await admin.rpc("files_due_for_purge", { p_days: config.days, p_limit: 100 }),
        );
        let removed = 0;
        let failures = 0;
        for (const file of due) {
          const result = await admin.storage.from(file.bucket).remove([file.path]);
          if (result.error) {
            failures += 1;
            continue;
          }
          const recorded = await admin.rpc("record_file_purged", {
            p_kind: file.kind,
            p_file_id: file.file_id,
          });
          if (recorded.error) failures += 1;
          else removed += 1;
        }
        return { summary: { removed }, failures };
      },
    },
    {
      // Old job records, support chats older than 90 days, and files buyers picked but never ordered (older than 24 hours).
      name: "housekeeping",
      run: async () => {
        const removed = unwrap("prune job runs", await admin.rpc("prune_job_runs"));
        const abandoned = unwrap(
          "list abandoned uploads",
          await admin.rpc("abandoned_uploads_due", { p_limit: 100 }),
        );
        let uploads = 0;
        let failures = 0;
        for (const upload of abandoned) {
          const paths = [upload.incoming_path, upload.storage_path].filter(
            (path): path is string => typeof path === "string" && path.length > 0,
          );
          // Removing a path that is already gone is not an error.
          const result = await admin.storage.from(DOCUMENT_BUCKET).remove(paths);
          if (result.error) {
            failures += 1;
            continue;
          }
          const recorded = await admin.rpc("record_upload_removed", { p_upload_id: upload.upload_id });
          if (recorded.error) failures += 1;
          else uploads += 1;
        }
        const chats = unwrap("remove old support chats", await admin.rpc("purge_support_chats"));
        const homework = await clearExpiredHomework(admin);
        failures += homework.failed;
        return { summary: { removed, uploads, chats, homework: homework.cleared }, failures };
      },
    },
  ];
}

/** Every scheduled job once. Called by the scheduler about once a minute. */
export async function runAllJobs(): Promise<RunSummary> {
  if (backend() === "firebase") return runAllJobsFirebase();
  const admin = createSupabaseAdminClient();
  const summary = await runJobs(definitions(), {
    claim: async (job, leaseSeconds) =>
      unwrap("claim job", await admin.rpc("claim_job", { p_job: job, p_lease_seconds: leaseSeconds })),
    record: async ({ job, ok, durationMs, summary: counts, error }) => {
      unwrap(
        "record job result",
        await admin.rpc("record_job_result", {
          p_job: job,
          p_ok: ok,
          p_duration_ms: Math.round(durationMs),
          p_summary: counts,
          p_error: error ?? undefined,
        }),
      );
    },
  });
  if (summary.failed > 0) {
    logger.warn("Some scheduled jobs failed", {
      failed: summary.jobs.filter((job) => job.status === "failed").map((job) => job.job),
    });
  }
  return summary;
}

/**
 * Homework requests with 30 days of silence: the stored files go first, then the
 * database rows (the database keeps only the money facts of a paid request).
 * A file that cannot be removed leaves its row for the next run.
 */
async function clearExpiredHomework(
  admin: ReturnType<typeof createSupabaseAdminClient>,
): Promise<{ cleared: number; failed: number }> {
  const due = unwrap("list expired homework", await admin.rpc("homework_expired", { p_limit: 50 }));
  let cleared = 0;
  let failed = 0;
  for (const item of due) {
    const paths = [item.storage_path, item.incoming_path].filter(
      (path): path is string => typeof path === "string" && path.length > 0,
    );
    if (paths.length > 0) {
      // Removing a path that is already gone is not an error.
      const result = await admin.storage.from(HOMEWORK_BUCKET).remove(paths);
      if (result.error) {
        failed += 1;
        continue;
      }
    }
    const recorded = await admin.rpc("record_homework_removed", { p_kind: item.kind, p_id: item.id });
    if (recorded.error) failed += 1;
    else cleared += 1;
  }
  return { cleared, failed };
}

/** The same schedule on Firestore. Jobs not yet ported are listed in orders-firebase/scheduler.ts. */
async function runAllJobsFirebase(): Promise<RunSummary> {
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
