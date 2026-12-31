// Live chat with the team on the Store (Firestore in production). Port of
// 20261221000100_support_chat.sql. A visitor, signed in or not, is recognised by the hash
// of a secret in their cookie; only the hash is stored. The hash maps to one conversation
// (`supportKeys/{hash}`), created in the same transaction as the conversation.
//
// Collections: supportKeys, supportConversations, supportMessages.

import { AppError } from "@/lib/errors";
import { newId } from "@/lib/store/keys";
import type { Store } from "@/lib/store/types";

import { ms, notificationPath, notifyAdmins, type Deps } from "../orders-firebase/engine";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
export const SUPPORT_RETENTION_DAYS = 90;
const invalid = (m: string) => new AppError("VALIDATION", m);
const idOf = (path: string) => path.split("/").at(-1)!;

export async function supportSend(deps: Deps, input: { keyHash: string; userId: string | null; name: string; body: string }): Promise<string> {
  if (!/^[0-9a-f]{64}$/.test(input.keyHash)) throw invalid("The chat could not be identified. Reload the page");
  const body = input.body.trim();
  if (body.length < 1 || body.length > 2000) throw invalid("Write a message of up to 2000 characters");
  const who = input.name.trim();
  const at = deps.now().toISOString();
  return deps.store.transaction(async (tx) => {
    const key = await tx.get(`supportKeys/${input.keyHash}`);
    let convId = key?.conversationId as string | undefined;
    const conv = convId ? await tx.get(`supportConversations/${convId}`) : null;
    if (!conv) {
      if (who.length < 1 || who.length > 80) throw invalid("Enter your name");
      const recent = await tx.query({ collection: "supportConversations", orderBy: ["createdAt", "desc"], limit: 30 });
      if (recent.length >= 30 && ms(at) - ms(recent[29]!.data.createdAt) < 10 * MINUTE) throw new AppError("RATE_LIMITED", "Chat is busy right now. Try again in a few minutes");
      convId = newId();
    } else {
      const last = await tx.query({ collection: "supportMessages", where: [["conversationId", convId!]], orderBy: ["seq", "desc"], limit: 60 });
      if (last.filter((m) => m.data.fromAdmin === false && ms(at) - ms(m.data.createdAt) < HOUR).length >= 30) {
        throw new AppError("RATE_LIMITED", "Too many messages. Wait a little before sending more");
      }
    }
    const name = (conv?.displayName as string | undefined) ?? who;
    const told = await tx.get(notificationPath("admins", `support:${convId}:${Math.floor(ms(at) / (5 * MINUTE))}`));
    const seq = ((conv?.messageCount as number | undefined) ?? 0) + 1;
    if (!conv) {
      tx.create(`supportKeys/${input.keyHash}`, { conversationId: convId, createdAt: at });
      tx.create(`supportConversations/${convId}`, { userId: input.userId, displayName: who, status: "open", awaitingReply: true, lastMessageAt: at, createdAt: at, messageCount: seq });
    } else {
      tx.update(`supportConversations/${convId}`, { status: "open", awaitingReply: true, lastMessageAt: at, userId: (conv.userId as string | null) ?? input.userId, messageCount: seq });
    }
    tx.create(`supportMessages/${newId()}`, { conversationId: convId, seq, fromAdmin: false, senderId: input.userId, body, createdAt: at });
    if (!told) notifyAdmins(tx, "support.message", "New chat message", `${name} wrote in live chat. Open Live chat to reply.`, `support:${convId}:${Math.floor(ms(at) / (5 * MINUTE))}`, at);
    return convId!;
  });
}

/** A visitor's own conversation, found only from their cookie hash. */
export async function supportThread(store: Store, keyHash: string) {
  const key = await store.get(`supportKeys/${keyHash}`);
  const conv = key ? await store.get(`supportConversations/${key.conversationId as string}`) : null;
  if (!key || !conv) return { messages: [], closed: false };
  const rows = await store.query({ collection: "supportMessages", where: [["conversationId", key.conversationId as string]], orderBy: ["seq", "asc"], limit: 500 });
  return { messages: rows.map((m) => ({ id: idOf(m.path), fromAdmin: m.data.fromAdmin as boolean, body: m.data.body as string, createdAt: m.data.createdAt as string })), closed: conv.status === "closed" };
}

export async function adminConversations(store: Store) {
  const rows = await store.query({ collection: "supportConversations", orderBy: ["lastMessageAt", "desc"], limit: 400 });
  const sorted = rows
    .sort((a, b) => Number(b.data.status === "open") - Number(a.data.status === "open") || Number(b.data.awaitingReply) - Number(a.data.awaitingReply) || String(b.data.lastMessageAt).localeCompare(String(a.data.lastMessageAt)))
    .slice(0, 200);
  const out = [];
  for (const c of sorted) {
    const last = (await store.query({ collection: "supportMessages", where: [["conversationId", idOf(c.path)]], orderBy: ["seq", "desc"], limit: 1 }))[0];
    out.push({ id: idOf(c.path), display_name: c.data.displayName as string, is_account: !!c.data.userId, status: c.data.status as string, awaiting_reply: c.data.awaitingReply as boolean, last_message_at: c.data.lastMessageAt as string, last_body: ((last?.data.body as string | undefined) ?? "").slice(0, 120) });
  }
  return out;
}

export async function adminThread(store: Store, conversationId: string) {
  const conv = await store.get(`supportConversations/${conversationId}`);
  if (!conv) return [];
  const rows = await store.query({ collection: "supportMessages", where: [["conversationId", conversationId]], orderBy: ["seq", "asc"], limit: 500 });
  return rows.map((m) => ({ id: idOf(m.path), from_admin: m.data.fromAdmin as boolean, body: m.data.body as string, created_at: m.data.createdAt as string, display_name: conv.displayName as string, status: conv.status as string }));
}

export async function adminReply(deps: Deps, adminId: string, conversationId: string, text: string): Promise<void> {
  const body = text.trim();
  if (body.length < 1 || body.length > 2000) throw invalid("Write a reply of up to 2000 characters");
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const conv = await tx.get(`supportConversations/${conversationId}`);
    if (!conv) throw new AppError("NOT_FOUND", "That conversation was not found");
    const seq = ((conv.messageCount as number | undefined) ?? 0) + 1;
    tx.update(`supportConversations/${conversationId}`, { awaitingReply: false, status: "open", lastMessageAt: at, messageCount: seq });
    tx.create(`supportMessages/${newId()}`, { conversationId, seq, fromAdmin: true, senderId: adminId, body, createdAt: at });
  });
}

export async function adminClose(deps: Deps, conversationId: string): Promise<void> {
  await deps.store.transaction(async (tx) => {
    if (!(await tx.get(`supportConversations/${conversationId}`))) throw new AppError("NOT_FOUND", "That conversation was not found");
    tx.update(`supportConversations/${conversationId}`, { status: "closed", awaitingReply: false });
  });
}

/** Removes conversations with no message for 90 days, with their messages and cookie keys. */
export async function purgeSupportChats(deps: Deps): Promise<number> {
  const cutoff = ms(deps.now().toISOString()) - SUPPORT_RETENTION_DAYS * DAY;
  const old = (await deps.store.query({ collection: "supportConversations", orderBy: ["lastMessageAt", "asc"], limit: 100 })).filter((c) => ms(c.data.lastMessageAt) < cutoff);
  for (const c of old) {
    const id = idOf(c.path);
    for (;;) {
      const gone = await deps.store.transaction(async (tx) => {
        const rows = await tx.query({ collection: "supportMessages", where: [["conversationId", id]], limit: 200 });
        rows.forEach((m) => tx.delete(m.path));
        return rows.length;
      });
      if (gone < 200) break;
    }
    const keys = await deps.store.query({ collection: "supportKeys", where: [["conversationId", id]] });
    await deps.store.transaction(async (tx) => {
      keys.forEach((k) => tx.delete(k.path));
      tx.delete(c.path);
    });
  }
  return old.length;
}
