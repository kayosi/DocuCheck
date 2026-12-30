import { createHash, timingSafeEqual } from "node:crypto";

import { NextResponse, type NextRequest } from "next/server";

import { readOutboxConfig } from "@/features/outbox/config";
import { sendTelegram } from "@/features/outbox/providers";
import { parseTelegramUpdate, REPLIES } from "@/features/telegram/webhook";
import { backend } from "@/lib/backend";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

// Telegram calls this when someone writes to the bot. Register it with
// setWebhook and a secret_token equal to TELEGRAM_WEBHOOK_SECRET; Telegram sends
// the secret in X-Telegram-Bot-Api-Secret-Token. NOT TESTED against the live
// service: see docs/AUTOMATION.md.

const digest = (value: string) => createHash("sha256").update(value).digest();
const reply = (status: number, body: object = {}) =>
  NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

export async function POST(request: NextRequest) {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() ?? "";
  if (secret.length < 16) return reply(503, { error: "Not configured." });
  const given = request.headers.get("x-telegram-bot-api-secret-token") ?? "";
  if (!timingSafeEqual(digest(given), digest(secret))) return reply(401, { error: "Not authorised." });

  const config = readOutboxConfig(process.env).telegram;
  if (!config) return reply(503, { error: "Not configured." });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return reply(200);
  }
  const action = parseTelegramUpdate(body);
  if (action.kind === "ignore") return reply(200);

  let text: string = REPLIES.help;
  if (action.kind === "link") {
    let data: string | null = null;
    if (backend() === "firebase") {
      try {
        const [{ linkTelegram }, { orderDeps }] = await Promise.all([import("@/features/orders-firebase/telegram"), import("@/features/orders-firebase/runtime")]);
        data = await linkTelegram(orderDeps(), action.code, action.chatId);
      } catch (error) {
        logger.error("Telegram link failed", { error });
        return reply(200);
      }
    } else {
      const result = await createSupabaseAdminClient().rpc("link_telegram", { p_code: action.code, p_chat_id: action.chatId });
      if (result.error) {
        logger.error("Telegram link failed", { error: result.error });
        return reply(200);
      }
      data = result.data;
    }
    text = data === "linked" ? REPLIES.linked : data === "taken" ? REPLIES.taken : REPLIES.invalid;
  }
  const sent = await sendTelegram(config, { text, chatId: action.chatId });
  if (!sent.ok) logger.warn("Could not answer a Telegram message");
  // Always 200: Telegram would otherwise retry the same update.
  return reply(200);
}
