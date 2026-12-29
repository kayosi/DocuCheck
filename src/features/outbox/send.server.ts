import "server-only";

import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { readOutboxConfig } from "./config";
import { sendEmail, sendTelegram, type SendResult } from "./providers";

const BATCH = 25;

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

  if (backend() === "firebase") {
    const [{ runOutbox: run }, { orderDeps }] = await Promise.all([import("../orders-firebase/outbox"), import("../orders-firebase/runtime")]);
    const result = await run(orderDeps(), { email: config.email, telegram: config.telegram, sendEmail, sendTelegram });
    return { ...summary, sent: result.sent, failed: result.failed };
  }

  const admin = createSupabaseAdminClient();
  const queued = unwrap(
    "claim outbound messages",
    await admin.rpc("claim_outbound", { p_channels: channels, p_limit: BATCH }),
  );
  for (const item of queued) {
    let result: SendResult;
    if (item.channel === "email" && config.email && item.email) {
      result = await sendEmail(config.email, {
        to: item.email,
        subject: item.title,
        text: `${item.body}\n\nSign in to Academic Tools Hub to see the details.`,
        key: item.notification_id,
      });
    } else if (item.channel === "telegram" && config.telegram) {
      result = await sendTelegram(config.telegram, {
        text: `${item.title}\n\n${item.body}`,
        // A checker's own chat; the administrator's messages carry none.
        chatId: item.chat_id,
      });
    } else {
      result = { ok: false, error: "No provider is configured for this message" };
    }
    try {
      unwrap(
        "record outbound result",
        await admin.rpc("record_outbound_result", {
          p_notification_id: item.notification_id,
          p_ok: result.ok,
          p_error: result.ok ? undefined : result.error,
        }),
      );
    } catch (error) {
      logger.error("Could not record a sent message", { error });
    }
    if (result.ok) summary.sent += 1;
    else summary.failed += 1;
  }
  return summary;
}
