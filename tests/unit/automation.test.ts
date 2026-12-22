import { describe, expect, it, vi } from "vitest";

import { runJobs, type JobDefinition, type JobStore } from "@/features/jobs/runner";
import { parseTelegramUpdate } from "@/features/telegram/webhook";

function store(held: Record<string, boolean> = {}) {
  const recorded: Array<{ job: string; ok: boolean; error: string | null; summary: unknown }> = [];
  const jobStore: JobStore = {
    claim: async (job) => held[job] ?? true,
    record: async (result) => {
      recorded.push(result);
    },
  };
  return { jobStore, recorded };
}
const job = (name: string, run: JobDefinition["run"]): JobDefinition => ({ name, run });

describe("runJobs", () => {
  it("runs every job in order and records each one", async () => {
    const { jobStore, recorded } = store();
    const order: string[] = [];
    const result = await runJobs(
      [
        job("deadlines", async () => (order.push("a"), { summary: { due: 2 }, failures: 0 })),
        job("outbox", async () => (order.push("b"), { summary: { sent: 1 }, failures: 0 })),
      ],
      jobStore,
    );
    expect(order).toEqual(["a", "b"]);
    expect(result).toMatchObject({ failed: 0, skipped: 0 });
    expect(recorded.map((r) => [r.job, r.ok])).toEqual([["deadlines", true], ["outbox", true]]);
  });

  it("keeps going after a job throws, and never records the error text", async () => {
    const { jobStore, recorded } = store();
    const result = await runJobs(
      [
        job("payments", async () => {
          throw new Error("secret key sk_live_123 rejected for buyer@example.com");
        }),
        job("outbox", async () => ({ summary: {}, failures: 0 })),
      ],
      jobStore,
    );
    expect(result.failed).toBe(1);
    expect(result.jobs[1]!.status).toBe("ok");
    const failed = recorded[0]!;
    expect(failed.ok).toBe(false);
    expect(JSON.stringify(failed)).not.toMatch(/sk_live|buyer@example/);
  });

  it("counts failed items as a failed run so they show up and are retried", async () => {
    const { jobStore, recorded } = store();
    const result = await runJobs(
      [job("outbox", async () => ({ summary: { sent: 3, failed: 2 }, failures: 2 }))],
      jobStore,
    );
    expect(result.failed).toBe(1);
    expect(recorded[0]).toMatchObject({ ok: false, summary: { sent: 3, failed: 2 } });
  });

  it("skips a job another server is already running", async () => {
    const { jobStore, recorded } = store({ deadlines: false });
    const run = vi.fn(async () => ({ summary: {}, failures: 0 }));
    const result = await runJobs([job("deadlines", run)], jobStore);
    expect(run).not.toHaveBeenCalled();
    expect(result).toMatchObject({ skipped: 1, failed: 0 });
    expect(recorded).toEqual([]);
  });

  it("survives the database refusing the lease or the record", async () => {
    const result = await runJobs(
      [job("a", async () => ({ summary: {}, failures: 0 })), job("b", async () => ({ summary: {}, failures: 0 }))],
      {
        claim: async (name) => {
          if (name === "a") throw new Error("down");
          return true;
        },
        record: async () => {
          throw new Error("down");
        },
      },
    );
    expect(result.jobs.map((j) => j.status)).toEqual(["failed", "ok"]);
  });
});

describe("parseTelegramUpdate", () => {
  const update = (text: string, type = "private", id = 4242) => ({
    message: { text, chat: { id, type } },
  });

  it("reads a link code from /start", () => {
    expect(parseTelegramUpdate(update("/start a1b2c3d4e5"))).toEqual({
      kind: "link",
      chatId: "4242",
      code: "A1B2C3D4E5",
    });
    expect(parseTelegramUpdate(update("/link@AcademicToolsHubBot A1B2C3D4E5")).kind).toBe("link");
  });

  it("answers anything else with help, but never in a group", () => {
    expect(parseTelegramUpdate(update("hello"))).toEqual({ kind: "help", chatId: "4242" });
    expect(parseTelegramUpdate(update("/start A1B2C3D4E5", "group", -100)).kind).toBe("ignore");
    expect(parseTelegramUpdate(update("/start A1B2C3D4E5", "supergroup")).kind).toBe("ignore");
  });

  it("ignores malformed input and codes of the wrong shape", () => {
    expect(parseTelegramUpdate(null).kind).toBe("ignore");
    expect(parseTelegramUpdate({ message: { chat: { id: "x" } } }).kind).toBe("ignore");
    expect(parseTelegramUpdate(update("/start short")).kind).toBe("help");
    expect(parseTelegramUpdate(update("/start A1B2C3D4E5 extra")).kind).toBe("help");
  });
});
