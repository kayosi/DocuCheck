import { z } from "zod";

// Telegram posts every message sent to the bot to the webhook. Only a private
// chat sending "/start CODE" (or "/link CODE") is acted on: the code, made on
// the checker's own account page, proves whose chat it is.

const updateSchema = z.object({
  message: z.object({
    text: z.string().max(4096).optional(),
    chat: z.object({ id: z.number().int(), type: z.string() }),
  }),
});

export type LinkRequest =
  | { kind: "link"; chatId: string; code: string }
  | { kind: "help"; chatId: string }
  | { kind: "ignore" };

export function parseTelegramUpdate(body: unknown): LinkRequest {
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return { kind: "ignore" };
  const { chat, text } = parsed.data.message;
  // A group chat must never be linked: everyone in it would read the messages.
  if (chat.type !== "private" || chat.id <= 0) return { kind: "ignore" };
  const chatId = String(chat.id);
  const match = /^\/(?:start|link)(?:@\w+)?\s+([A-Fa-f0-9]{10})\s*$/.exec((text ?? "").trim());
  if (match?.[1]) return { kind: "link", chatId, code: match[1].toUpperCase() };
  return { kind: "help", chatId };
}

export const REPLIES = {
  linked: "Telegram is connected. You will get new files, booking, deadline and message notices here.",
  invalid: "That code is not valid or has expired. Make a new one on your Academic Tools Hub account page.",
  taken: "This Telegram account is already connected to another checker.",
  help: "To connect, open your Academic Tools Hub account page, choose Connect Telegram, then send /start followed by the code you are shown.",
} as const;
