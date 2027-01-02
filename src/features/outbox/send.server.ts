import "server-only";


import { readOutboxConfig } from "./config";
import { sendEmail,sendTelegram } from "./providers";

export type OutboxSummary = {
  sent: number;
  failed: number;
  /** Channels that are queued but have no provider configured. */
  unconfigured: string[];
  problems: string[];
};

/**
 * Sends queued email and Telegram messages. Messages are taken in small batches
 * and never offered twice at once, so several servers can run this together.
 * A failed message is retried with a growing delay, and a channel that keeps
 * failing opens a case for the administrator.
 */
export async function runOutbox(
  env: Record<string, string | undefined> = process.env,
): Promise<OutboxSummary> {
  const config = readOutboxConfig(env);
  const summary: OutboxSummary = {
    sent: 0,
    failed: 0,
    unconfigured: [],
    problems: config.problems,
  };
  const channels = [config.email ? "email" : null, config.telegram ? "telegram" : null].filter(
    (channel): channel is string => channel !== null,
  );
  if (!config.email) summary.unconfigured.push("email");
  if (!config.telegram) summary.unconfigured.push("telegram");
  if (channels.length === 0) return summary;
  const [{ runOutbox: run }, { orderDeps }] = await Promise.all([import("../orders-firebase/outbox"), import("../orders-firebase/runtime")]);
  const result = await run(orderDeps(), { email: config.email, telegram: config.telegram, sendEmail, sendTelegram });
  return { ...summary, sent: result.sent, failed: result.failed };
}
