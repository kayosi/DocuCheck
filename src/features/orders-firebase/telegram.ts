// Linking a checker's Telegram chat, on the Store. Ports of create_telegram_link_code,
// link_telegram, unlink_telegram and seller_telegram_linked.
//
// The code is made on the checker's own account page and sent to the bot from their
// private chat: that proves the chat is theirs. A code lasts fifteen minutes and works once.

import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import type { Store } from "@/lib/store/types";

import { ms, type Deps } from "./engine";

const CODE_MINUTES = 15;

export async function createTelegramCode(deps: Deps, sellerId: string): Promise<string> {
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const [seller, own] = await Promise.all([
      tx.get(`sellers/${sellerId}`),
      tx.query({ collection: "telegramCodes", where: [["userId", sellerId]], limit: 20 }),
    ]);
    if (!seller) throw new AppError("FORBIDDEN", "Only an approved checker can link Telegram");
    for (const old of own) tx.delete(old.path);
    const code = newId().replace(/-/g, "").slice(0, 10).toUpperCase();
    tx.create(`telegramCodes/${code}`, { userId: sellerId, createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + CODE_MINUTES * 60_000).toISOString() });
    return code;
  });
}

/** Called by the webhook. Says nothing about why a link failed beyond the outcome. */
export async function linkTelegram(deps: Deps, code: string, chatId: string): Promise<"linked" | "invalid" | "taken"> {
  if (!/^[0-9]{1,20}$/.test(chatId)) return "invalid";
  const key = code.trim().toUpperCase();
  if (!/^[A-F0-9]{10}$/.test(key)) return "invalid";
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const link = await tx.get(`telegramCodes/${key}`);
    if (!link || ms(link.expiresAt) <= ms(at)) return "invalid" as const;
    const userId = link.userId as string;
    const [seller, others] = await Promise.all([
      tx.get(`sellers/${userId}`),
      tx.query({ collection: "sellers", where: [["telegramChatId", chatId]], limit: 5 }),
    ]);
    if (!seller) return "invalid" as const;
    if (others.some((o) => o.path !== `sellers/${userId}`)) return "taken" as const;
    tx.update(`sellers/${userId}`, { telegramChatId: chatId });
    tx.delete(`telegramCodes/${key}`);
    writeAudit(tx, { actorId: userId, action: "seller.telegram_linked", entityType: "sellers", entityId: userId, details: {}, at });
    return "linked" as const;
  });
}

export async function unlinkTelegram(deps: Deps, sellerId: string): Promise<void> {
  await deps.store.transaction(async (tx) => {
    const seller = await tx.get(`sellers/${sellerId}`);
    if (!seller?.telegramChatId) return;
    tx.update(`sellers/${sellerId}`, { telegramChatId: null });
    writeAudit(tx, { actorId: sellerId, action: "seller.telegram_unlinked", entityType: "sellers", entityId: sellerId, details: {}, at: deps.now().toISOString() });
  });
}

export async function sellerTelegramLinked(store: Store, sellerId: string): Promise<boolean> {
  return !!(await store.get(`sellers/${sellerId}`))?.telegramChatId;
}
