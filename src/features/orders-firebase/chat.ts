// Private order chat between a buyer and the checker holding the order, on the Store.
// Ports of chat_seat, chat_state, chat_messages_for, register_chat_upload,
// record_chat_inspection, send_chat_message, chat_attachment, admin_chat,
// admin_flagged_chats and apply_chat_scan of 20261201000500_order_chat.sql.
//
// Neither side sees the other's name. Contact details are blocked, and the
// administrator may read a conversation to settle a dispute (recorded).

import { chatFileProblem, chatTypeFor, MAX_CHAT_FILE_BYTES, MAX_CHAT_MESSAGE } from "@/features/chat/rules";
import type { ScanStatus } from "@/features/documents/scanner";
import { contentProblem } from "@/features/uploads/content";
import { processUpload, type UploadOutcome } from "@/features/uploads/process";
import { contactFlag, contactProblem } from "@/lib/contact-filter";
import { AppError } from "@/lib/errors";
import type { ObjectStore } from "@/lib/object-store";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import type { Found, Store, Tx } from "@/lib/store/types";

import { hasOpenReportClaim } from "./claim-core";
import { ms, notificationPath, notify, notifyAdmins, ref, nairobiDay, type Deps } from "./engine";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
export const CHAT_UPLOADS_PER_HOUR = 10;
export const CHAT_MESSAGES_PER_10_MIN = 20;
const idOf = (path: string) => path.split("/").at(-1)!;
const invalid = (m: string) => new AppError("VALIDATION", m);
const conflict = (m: string) => new AppError("CONFLICT", m);

export type ChatDeps = Deps & { objects: ObjectStore };
export type Seat = { seat: "buyer" | "seller"; assignmentId: string; canWrite: boolean; orderNumber: number; orderId: string; buyerId: string; sellerId: string };

/**
 * Who may use a conversation, and whether they may write. A buyer talks to whoever
 * holds the order now; a checker only ever sees their own turn at it. Reading ends
 * with nothing; writing needs live work or an open complaint. Reads only.
 */
export async function chatSeat(tx: Pick<Tx, "get" | "query">, orderId: string, userId: string): Promise<Seat | null> {
  const order = await tx.get(`orders/${orderId}`);
  if (!order) return null;
  const isBuyer = order.buyerId === userId;
  const assignments = await tx.query({ collection: "assignments", where: [["orderId", orderId]], limit: 50 });
  const mine = assignments.filter((a) => isBuyer || a.data.sellerId === userId);
  const latest = [...mine].sort((a, b) => String(b.data.createdAt).localeCompare(String(a.data.createdAt)))[0];
  if (!latest) return null;
  if (!isBuyer && latest.data.sellerId !== userId) return null;
  let canWrite = latest.data.releasedAt === null && ["assigned", "delivered", "completed"].includes(order.status as string);
  if (canWrite && order.status === "completed") canWrite = hasOpenReportClaim(await tx.query({ collection: "claims", where: [["orderId", orderId]], limit: 100 }));
  if (canWrite && !isBuyer) canWrite = (await tx.get(`sellers/${userId}`))?.status === "active";
  return {
    seat: isBuyer ? "buyer" : "seller", assignmentId: idOf(latest.path), canWrite, orderNumber: order.orderNumber as number,
    orderId, buyerId: order.buyerId as string, sellerId: latest.data.sellerId as string,
  };
}

export async function chatState(store: Store, userId: string, orderId: string) {
  const seat = await chatSeat(store, orderId, userId);
  return seat ? { seat: seat.seat, can_write: seat.canWrite, order_number: seat.orderNumber } : null;
}

export async function chatMessagesFor(store: Store, userId: string, orderId: string) {
  const seat = await chatSeat(store, orderId, userId);
  if (!seat) return [];
  const [messages, uploads] = await Promise.all([
    store.query({ collection: "chatMessages", where: [["assignmentId", seat.assignmentId]], orderBy: ["createdAt", "asc"], limit: 300 }),
    store.query({ collection: "chatUploads", where: [["assignmentId", seat.assignmentId]], limit: 300 }),
  ]);
  const byMessage = new Map(uploads.filter((u) => u.data.messageId).map((u) => [u.data.messageId as string, u]));
  return messages
    .filter((m) => !m.data.blockedReason)
    .map((m) => {
      const u = byMessage.get(idOf(m.path));
      const mine = m.data.senderId === userId;
      return {
        message_id: idOf(m.path), sender: mine ? "me" : m.data.senderRole === "buyer" ? "buyer" : "checker", body: (m.data.body as string | null) ?? null,
        attachment_id: u ? idOf(u.path) : null, attachment_mime: (u?.data.mimeType as string | undefined) ?? null, attachment_size: (u?.data.sizeBytes as number | undefined) ?? null,
        attachment_ready: !!u && ["verified", "used"].includes(u.data.status as string) && (u.data.scanStatus === "clean" || (mine && u.data.scanStatus !== "infected")),
        created_at: m.data.createdAt as string,
      };
    });
}

// ---------------------------------------------------------------------------
// Attachments
// ---------------------------------------------------------------------------
export async function registerChatUpload(
  deps: ChatDeps, input: { userId: string; orderId: string; filename: string; sizeBytes: number },
): Promise<{ uploadId: string; uploadUrl: string; headers: Record<string, string> }> {
  const problem = chatFileProblem(input.filename, input.sizeBytes);
  const mimeType = chatTypeFor(input.filename);
  if (problem || !mimeType) throw invalid("Attach a PDF, Word document, PNG or JPEG of 10 MB or less");
  const uploadId = newId();
  const incomingPath = `incoming/${input.userId}/${uploadId}`;
  await deps.store.transaction(async (tx) => {
    const now = deps.now();
    const seat = await chatSeat(tx, input.orderId, input.userId);
    if (!seat) throw new AppError("NOT_FOUND", "Conversation not found");
    if (!seat.canWrite) throw conflict("This conversation is read-only");
    const recent = await tx.query({ collection: "chatUploads", where: [["uploaderId", input.userId]], orderBy: ["createdAt", "desc"], limit: CHAT_UPLOADS_PER_HOUR });
    if (recent.filter((u) => now.getTime() - ms(u.data.createdAt) < HOUR).length >= CHAT_UPLOADS_PER_HOUR) {
      throw new AppError("RATE_LIMITED", "Too many attachments. Try again in an hour");
    }
    tx.create(`chatUploads/${uploadId}`, {
      orderId: input.orderId, assignmentId: seat.assignmentId, uploaderId: input.userId, originalFilename: input.filename.slice(0, 255), mimeType,
      sizeBytes: input.sizeBytes, incomingPath, storagePath: null, sha256: null, scanStatus: "pending", scannedAt: null, status: "awaiting",
      rejectionReason: null, messageId: null, createdAt: now.toISOString(),
    });
  });
  const uploadUrl = await deps.objects.createUploadUrl(incomingPath, { mimeType, maxBytes: MAX_CHAT_FILE_BYTES });
  return { uploadId, uploadUrl, headers: { "content-type": mimeType, "x-goog-content-length-range": `0,${MAX_CHAT_FILE_BYTES}` } };
}

export async function completeChatUpload(
  deps: ChatDeps, userId: string, uploadId: string, scan?: (file: { bytes: Buffer; sha256: string }) => Promise<ScanStatus>,
): Promise<UploadOutcome> {
  const upload = await deps.store.get(`chatUploads/${uploadId}`);
  if (!upload || upload.uploaderId !== userId) throw new AppError("NOT_FOUND", "Upload not found.");
  const settled = async (): Promise<UploadOutcome> => {
    const current = await deps.store.get(`chatUploads/${uploadId}`);
    return current?.status === "rejected"
      ? { accepted: false, reason: (current.rejectionReason as string | null) ?? "This file was not accepted." }
      : { accepted: true, scanStatus: (current?.scanStatus ?? "pending") as ScanStatus };
  };
  if (upload.status !== "awaiting") return settled();
  return processUpload({
    bucket: deps.objects, id: uploadId, incomingPath: upload.incomingPath as string, sizeBytes: upload.sizeBytes as number,
    mimeType: upload.mimeType as string, contentProblem, scan,
    record: (result) =>
      deps.store.transaction(async (tx) => {
        const current = await tx.get(`chatUploads/${uploadId}`);
        if (!current || current.status !== "awaiting") return false;
        tx.update(`chatUploads/${uploadId}`, {
          status: result.accepted ? "verified" : "rejected", storagePath: result.accepted ? (result.storagePath ?? null) : null, sha256: result.sha256,
          scanStatus: result.scanStatus, scannedAt: result.scanStatus !== "pending" ? deps.now().toISOString() : null, rejectionReason: result.reason?.slice(0, 500) ?? null,
        });
        return true;
      }),
    settled,
  });
}

/** A file somebody attached: for a participant if clean, or for its own sender. */
export async function chatAttachment(store: Store, userId: string, uploadId: string) {
  const u = await store.get(`chatUploads/${uploadId}`);
  if (!u || !["verified", "used"].includes(u.status as string) || !u.messageId) return null;
  const seat = await chatSeat(store, u.orderId as string, userId);
  if (!seat || seat.assignmentId !== u.assignmentId) return null;
  if (!(u.scanStatus === "clean" || (u.uploaderId === userId && u.scanStatus !== "infected"))) return null;
  return { storage_path: u.storagePath as string, mime_type: u.mimeType as string, original_filename: u.originalFilename as string };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------
/** Sends a message, or records that it was refused. */
export async function sendChatMessage(
  deps: Deps, input: { userId: string; orderId: string; body: string | null; uploadId?: string | null },
): Promise<{ outcome: "sent" } | { outcome: "blocked"; reason: string }> {
  const body = input.body?.trim() || null;
  return deps.store.transaction(async (tx) => {
    const now = deps.now();
    const at = now.toISOString();
    const seat = await chatSeat(tx, input.orderId, input.userId);
    if (!seat) throw new AppError("NOT_FOUND", "Conversation not found");
    if (!seat.canWrite) throw conflict("This conversation is read-only");
    if (!body && !input.uploadId) throw invalid("Write a message or attach a file");
    if (body && body.length > MAX_CHAT_MESSAGE) throw invalid("Use 2000 characters or fewer");
    const recent = await tx.query({ collection: "chatMessages", where: [["senderId", input.userId]], orderBy: ["createdAt", "desc"], limit: 50 });
    if (recent.filter((m) => now.getTime() - ms(m.data.createdAt) < 10 * MINUTE).length >= CHAT_MESSAGES_PER_10_MIN) {
      throw new AppError("RATE_LIMITED", "You are sending messages too quickly. Wait a few minutes");
    }
    // One notice per ten minutes: read now, because a repeat would be refused as a duplicate.
    const other = seat.seat === "buyer" ? seat.sellerId : seat.buyerId;
    const noticeKey = `chat:${seat.assignmentId}:${other}:${Math.floor(now.getTime() / (10 * MINUTE))}`;
    const alreadyTold = (await tx.get(notificationPath(other, noticeKey))) !== null;
    let upload: Found | null = null;
    if (input.uploadId) {
      const data = await tx.get(`chatUploads/${input.uploadId}`);
      if (!data || data.uploaderId !== input.userId || data.assignmentId !== seat.assignmentId || data.status !== "verified" || data.messageId || data.scanStatus === "infected") {
        throw conflict("Attach the file again");
      }
      upload = { path: `chatUploads/${input.uploadId}`, data };
    }

    const messageId = newId();
    const problem = body ? contactProblem(body) : null;
    if (problem) {
      tx.create(`chatMessages/${messageId}`, {
        orderId: input.orderId, assignmentId: seat.assignmentId, senderId: input.userId, senderRole: seat.seat, body, blockedReason: `Contained ${problem}`.slice(0, 200),
        flagReason: null, review: true, createdAt: at,
      });
      const blockedToday = recent.filter((m) => m.data.blockedReason && now.getTime() - ms(m.data.createdAt) < DAY).length + 1;
      if (blockedToday >= 3) {
        notifyAdmins(tx, "chat.blocked", `Repeated blocked messages on ${ref(seat.orderNumber)}`,
          `A participant tried to share contact details ${blockedToday} times today. Open the conversation.`, `chat-blocked:${input.orderId}:${input.userId}:${nairobiDay(at)}`, at);
      }
      return { outcome: "blocked" as const, reason: `Messages cannot include ${problem}. Keep the conversation on this page; the administrator can help if needed.` };
    }

    const flag = body ? contactFlag(body) : null;
    tx.create(`chatMessages/${messageId}`, {
      orderId: input.orderId, assignmentId: seat.assignmentId, senderId: input.userId, senderRole: seat.seat, body, blockedReason: null,
      flagReason: flag?.slice(0, 200) ?? null, review: !!flag, createdAt: at,
    });
    if (upload) tx.update(upload.path, { messageId, status: "used" });
    if (!alreadyTold) notify(tx, other, "chat.message", `New message on ${ref(seat.orderNumber)}`, "Open the order to read it.", noticeKey, at);
    return { outcome: "sent" as const };
  });
}

// ---------------------------------------------------------------------------
// Scans of chat files
// ---------------------------------------------------------------------------
export async function applyChatScan(deps: Deps, uploadId: string, status: ScanStatus): Promise<void> {
  if (status === "pending") throw invalid("Give a scan result");
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const u = await tx.get(`chatUploads/${uploadId}`);
    if (!u || !["verified", "used"].includes(u.status as string) || !["pending", "failed"].includes(u.scanStatus as string)) throw conflict("This file has no scan outstanding");
    tx.update(`chatUploads/${uploadId}`, {
      scanStatus: status, scannedAt: at, ...(status === "infected" ? { status: "rejected", rejectionReason: "This file failed the security scan" } : {}),
    });
  });
}

export async function adminRecordChatScan(deps: Deps, input: { adminId: string; uploadId: string; clean: boolean; note: string }): Promise<void> {
  const note = input.note.trim();
  if (note.length < 5) throw invalid("Give a reason of at least 5 characters");
  if (note.length > 500) throw invalid("Use 500 characters or fewer");
  await applyChatScan(deps, input.uploadId, input.clean ? "clean" : "infected");
  await deps.store.transaction(async (tx) => {
    writeAudit(tx, { actorId: input.adminId, action: "chat.scan_recorded", entityType: "chatUploads", entityId: input.uploadId, details: { note, result: input.clean ? "clean" : "infected" }, at: deps.now().toISOString() });
  });
}

// ---------------------------------------------------------------------------
// Administrator
// ---------------------------------------------------------------------------
/** A whole conversation. Reading it is recorded, once an hour at most. */
export async function adminChat(deps: Deps, adminId: string, orderId: string) {
  const at = deps.now().toISOString();
  const [messages, uploads, seen] = await Promise.all([
    deps.store.query({ collection: "chatMessages", where: [["orderId", orderId]], orderBy: ["createdAt", "asc"], limit: 500 }),
    deps.store.query({ collection: "chatUploads", where: [["orderId", orderId]], limit: 500 }),
    deps.store.query({ collection: "auditLogs", where: [["entityId", orderId], ["action", "chat.inspected"]], limit: 50 }),
  ]);
  if (!seen.some((a) => a.data.actorId === adminId && ms(at) - ms(a.data.at) < HOUR)) {
    await deps.store.transaction(async (tx) => {
      writeAudit(tx, { actorId: adminId, action: "chat.inspected", entityType: "orders", entityId: orderId, details: {}, at });
    });
  }
  const byMessage = new Map(uploads.filter((u) => u.data.messageId).map((u) => [u.data.messageId as string, u]));
  return messages.map((m) => {
    const u = byMessage.get(idOf(m.path));
    return {
      message_id: idOf(m.path), sender_role: m.data.senderRole as string, body: (m.data.body as string | null) ?? null, blocked_reason: (m.data.blockedReason as string | null) ?? null,
      flag_reason: (m.data.flagReason as string | null) ?? null, attachment_id: u ? idOf(u.path) : null, attachment_name: (u?.data.originalFilename as string | undefined) ?? null,
      attachment_mime: (u?.data.mimeType as string | undefined) ?? null, attachment_size: (u?.data.sizeBytes as number | undefined) ?? null,
      attachment_scan: (u?.data.scanStatus as string | undefined) ?? null, created_at: m.data.createdAt as string,
    };
  });
}

/** Conversations with blocked or flagged messages in the last week. */
export async function adminFlaggedChats(store: Store, now: Date) {
  const found = await store.query({ collection: "chatMessages", where: [["review", true]], orderBy: ["createdAt", "desc"], limit: 500 });
  const groups = new Map<string, { blocked: number; flagged: number; last: string }>();
  for (const m of found) {
    if (now.getTime() - ms(m.data.createdAt) > 7 * DAY) continue;
    const g = groups.get(m.data.orderId as string) ?? { blocked: 0, flagged: 0, last: m.data.createdAt as string };
    if (m.data.blockedReason) g.blocked += 1;
    if (m.data.flagReason) g.flagged += 1;
    if ((m.data.createdAt as string) > g.last) g.last = m.data.createdAt as string;
    groups.set(m.data.orderId as string, g);
  }
  const rows = [];
  for (const [orderId, g] of groups) {
    const order = await store.get(`orders/${orderId}`);
    rows.push({ order_id: orderId, order_number: (order?.orderNumber as number) ?? 0, blocked_count: g.blocked, flagged_count: g.flagged, last_at: g.last });
  }
  return rows.sort((a, b) => b.last_at.localeCompare(a.last_at)).slice(0, 100);
}
