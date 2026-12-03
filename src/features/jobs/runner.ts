// Runs the scheduled jobs one after another. Pure: the database and the clock
// come in as arguments, so the rules can be tested without either.
//   - A job already running elsewhere is skipped, not run twice.
//   - One failing job never stops the others.
//   - Every run is recorded, and what is recorded never holds a name, address,
//     message or the text of an error: counts and fixed words only.

export type JobOutcome = {
  /** Counts only. */
  summary: Record<string, number>;
  /** Items that failed and will be retried on the next run. */
  failures: number;
};

export type JobDefinition = {
  name: string;
  run: () => Promise<JobOutcome>;
};

export type JobStore = {
  /** True if this server now holds the job. */
  claim: (job: string, leaseSeconds: number) => Promise<boolean>;
  record: (result: {
    job: string;
    ok: boolean;
    durationMs: number;
    summary: Record<string, number>;
    error: string | null;
  }) => Promise<void>;
};

export type JobResult = {
  job: string;
  status: "ok" | "failed" | "skipped";
  durationMs: number;
  summary: Record<string, number>;
};

export type RunSummary = { jobs: JobResult[]; failed: number; skipped: number };

const LEASE_SECONDS = 240;

export async function runJobs(
  jobs: JobDefinition[],
  store: JobStore,
  now: () => number = Date.now,
): Promise<RunSummary> {
  const results: JobResult[] = [];
  for (const job of jobs) {
    let held = false;
    try {
      held = await store.claim(job.name, LEASE_SECONDS);
    } catch {
      results.push({ job: job.name, status: "failed", durationMs: 0, summary: {} });
      continue;
    }
    if (!held) {
      results.push({ job: job.name, status: "skipped", durationMs: 0, summary: {} });
      continue;
    }

    const started = now();
    let ok = true;
    let summary: Record<string, number> = {};
    let error: string | null = null;
    try {
      const outcome = await job.run();
      summary = outcome.summary;
      if (outcome.failures > 0) {
        ok = false;
        error = `${outcome.failures} item(s) failed and will be retried`;
      }
    } catch {
      ok = false;
      error = "The job stopped with an error. See the server log.";
    }
    const durationMs = Math.max(0, now() - started);
    try {
      await store.record({ job: job.name, ok, durationMs, summary, error });
    } catch {
      // The run happened; only its record is missing. The next run records itself.
    }
    results.push({ job: job.name, status: ok ? "ok" : "failed", durationMs, summary });
  }
  return {
    jobs: results,
    failed: results.filter((r) => r.status === "failed").length,
    skipped: results.filter((r) => r.status === "skipped").length,
  };
}
