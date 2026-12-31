// Homework help on the Store (Firestore in production): a buyer sends a request with an
// optional file, the team and the buyer trade price offers, the buyer reports a payment,
// an administrator confirms it. Port of 20261222000100_homework_help.sql.
//
// Collections: homeworkRequests, homeworkUploads, homeworkMessages.
// A transaction reads the request, checks the state, then writes the message and the request
// together, so two people answering at once cannot both win. The files and chat of a request
// with no activity for 30 days are removed; a paid request keeps only its money facts.

import { chatTypeFor } from "@/features/chat/rules";
import { contentProblem } from "@/features/uploads/content";
import { processUpload, type UploadOutcome } from "@/features/uploads/process";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import type { ObjectStore } from "@/lib/object-store";
import { isClaimed, prepareUnique } from "@/lib/store/unique";
import type { Doc, Store, Tx } from "@/lib/store/types";

import type { ScanStatus } from "../documents/scanner";
import { ms, notificationPath, notify, notifyAdmins, type Deps } from "../orders-firebase/engine";

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;
export const HOMEWORK_FILE_BYTES = 25 * 1024 * 1024;
export const RETENTION_DAYS = 30;
const invalid = (m: string) => new AppError("VALIDATION", m);
const conflict = (m: string) => new AppError("CONFLICT", m);
const missing = () => new AppError("NOT_FOUND", "Request not found");
const idOf = (path: string) => path.split("/").at(-1)!;

export type HomeworkDeps = Deps & { objects: ObjectStore };
type Side = "buyer" | "admin";

// ---------------------------------------------------------------------------
// File
// ---------------------------------------------------------------------------

export async function registerHomeworkUpload(deps: HomeworkDeps, input: { userId: string; filename: string; sizeBytes: number }) {
  const mimeType = chatTypeFor(input.filename);
  if (!mimeType || !Number.isInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > HOMEWORK_FILE_BYTES) {
    throw invalid("Attach a PDF, Word document, PNG or JPEG of 25 MB or less");
  }
  const uploadId = newId();
  const incomingPath = `incoming/${input.userId}/${uploadId}`;
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const buyer = await tx.get(`users/${input.userId}`);
    if (!buyer || buyer.role !== "buyer") throw new AppError("FORBIDDEN");
    const recent = await tx.query({ collection: "homeworkUploads", where: [["uploaderId", input.userId]], orderBy: ["createdAt", "desc"], limit: 10 });
    if (recent.filter((u) => ms(at) - ms(u.data.createdAt) < HOUR).length >= 10) throw new AppError("RATE_LIMITED", "Too many uploads. Try again in an hour");
    tx.create(`homeworkUploads/${uploadId}`, {
      uploaderId: input.userId, requestId: null, originalFilename: input.filename.slice(0, 255), mimeType, sizeBytes: input.sizeBytes, incomingPath,
      storagePath: null, sha256: null, scanStatus: "pending", scannedAt: null, status: "awaiting", rejectionReason: null, createdAt: at,
    });
  });
  const uploadUrl = await deps.objects.createUploadUrl(incomingPath, { mimeType, maxBytes: HOMEWORK_FILE_BYTES });
  return { uploadId, uploadUrl, headers: { "content-type": mimeType, "x-goog-content-length-range": `0,${HOMEWORK_FILE_BYTES}` } };
}

export async function completeHomeworkUpload(
  deps: HomeworkDeps, userId: string, uploadId: string, scan?: (file: { bytes: Buffer; sha256: string }) => Promise<ScanStatus>,
): Promise<UploadOutcome> {
  const upload = await deps.store.get(`homeworkUploads/${uploadId}`);
  if (!upload || upload.uploaderId !== userId) throw new AppError("NOT_FOUND", "Upload not found.");
  const settled = async (): Promise<UploadOutcome> => {
    const current = await deps.store.get(`homeworkUploads/${uploadId}`);
    return current?.status === "rejected"
      ? { accepted: false, reason: (current.rejectionReason as string | null) ?? "This file was not accepted." }
      : { accepted: true, scanStatus: (current?.scanStatus ?? "pending") as ScanStatus };
  };
  if (upload.status !== "awaiting") return settled();
  return processUpload({
    bucket: deps.objects, id: uploadId, incomingPath: upload.incomingPath as string, sizeBytes: upload.sizeBytes as number, mimeType: upload.mimeType as string, contentProblem, scan,
    record: (result) =>
      deps.store.transaction(async (tx) => {
        const current = await tx.get(`homeworkUploads/${uploadId}`);
        if (!current || current.status !== "awaiting") return false;
        tx.update(`homeworkUploads/${uploadId}`, {
          status: result.accepted ? "verified" : "rejected", storagePath: result.accepted ? (result.storagePath ?? null) : null, sha256: result.sha256,
          scanStatus: result.scanStatus, scannedAt: result.scanStatus !== "pending" ? deps.now().toISOString() : null, rejectionReason: result.reason?.slice(0, 500) ?? null,
        });
        return true;
      }),
    settled,
  });
}

/** Only an administrator may open a request's file, and only when its scan did not fail. */
export async function adminHomeworkFile(store: Store, requestId: string) {
  const rows = await store.query({ collection: "homeworkUploads", where: [["requestId", requestId]], limit: 1 });
  const u = rows[0]?.data;
  return u?.storagePath ? { storage_path: u.storagePath as string, original_filename: u.originalFilename as string, scan_status: u.scanStatus as string } : null;
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

export async function createHomework(
  deps: Deps,
  input: { buyerId: string; requestId: string; uploadId: string | null; notes: string; dueAt: string; offerCents: number | null; currency: string },
): Promise<string> {
  const notes = input.notes.trim() || null;
  const at = deps.now().toISOString();
  // One request per form, however many times it is sent.
  const id = (await import("@/lib/store/keys")).keyId(`homework:${input.buyerId}:${input.requestId}`);
  return deps.store.transaction(async (tx) => {
    const buyer = await tx.get(`users/${input.buyerId}`);
    if (!buyer || buyer.role !== "buyer" || buyer.status !== "active") throw new AppError("FORBIDDEN");
    if (await tx.get(`homeworkRequests/${id}`)) return id;
    if (!notes && !input.uploadId) throw invalid("Add a file or write what you need done");
    if (notes && notes.length > 4000) throw invalid("Notes must be 4000 characters or fewer");
    const due = ms(input.dueAt);
    if (!Number.isFinite(due) || due < ms(at) + HOUR || due > ms(at) + 365 * DAY) throw invalid("Choose a deadline at least an hour from now");
    if (!["KES", "USDT"].includes(input.currency)) throw invalid("Choose KES or USDT");
    if (input.offerCents !== null && (!Number.isSafeInteger(input.offerCents) || input.offerCents < 100 || input.offerCents > 100_000_000)) {
      throw invalid("Enter an amount you are willing to pay, or leave it empty for a quote");
    }
    const mine = await tx.query({ collection: "homeworkRequests", where: [["buyerId", input.buyerId]], orderBy: ["createdAt", "desc"], limit: 60 });
    if (mine.filter((r) => r.data.status === "open" || r.data.status === "agreed").length >= 10) throw new AppError("RATE_LIMITED", "You have 10 requests in progress. Finish or close one first");
    if (mine.filter((r) => ms(at) - ms(r.data.createdAt) < DAY).length >= 10) throw new AppError("RATE_LIMITED", "Too many requests today. Try again tomorrow");
    let upload: Doc | null = null;
    if (input.uploadId) {
      upload = await tx.get(`homeworkUploads/${input.uploadId}`);
      if (!upload || upload.uploaderId !== input.buyerId || upload.status !== "verified" || upload.requestId) throw conflict("The file is not ready. Upload it again");
    }
    const told = await tx.get(notificationPath("admins", `homework-new:${id}`));
    let seq = 0;
    tx.create(`homeworkRequests/${id}`, {
      clientRequestId: input.requestId, buyerId: input.buyerId, buyerName: (buyer.fullName as string) ?? "", notes, dueAt: input.dueAt, currency: input.currency, status: "open",
      agreedCents: null, awaitingReplyFrom: "admin", paymentClaimedAt: null, paidAt: null, paidCents: null, paidMethod: null, paidReference: null, confirmedBy: null,
      closedReason: null, filesRemovedAt: null, lastActivityAt: at, createdAt: at, messageCount: 0,
    });
    if (input.uploadId) tx.update(`homeworkUploads/${input.uploadId}`, { requestId: id, status: "used" });
    if (input.offerCents !== null) {
      seq += 1;
      tx.create(`homeworkMessages/${newId()}`, { requestId: id, seq, fromAdmin: false, senderId: input.buyerId, kind: "offer", body: null, amountCents: input.offerCents, paymentMethod: null, paymentReference: null, createdAt: at });
      tx.update(`homeworkRequests/${id}`, { messageCount: seq });
    }
    if (!told) notifyAdmins(tx, "homework.new_request", "New homework help request", `${(buyer.fullName as string) || "A buyer"} sent a homework request. Open Homework help to reply.`, `homework-new:${id}`, at);
    return id;
  });
}

const view = (id: string, r: Doc, file: Doc | null) => ({
  id, buyer_id: r.buyerId as string, buyer_name: (r.buyerName as string) ?? "", status: r.status as string, notes: (r.notes as string | null) ?? null, due_at: r.dueAt as string,
  currency: r.currency as string, agreed_cents: (r.agreedCents as number | null) ?? null, awaiting_reply_from: r.awaitingReplyFrom as string,
  payment_claimed_at: (r.paymentClaimedAt as string | null) ?? null, paid_at: (r.paidAt as string | null) ?? null, paid_cents: (r.paidCents as number | null) ?? null,
  paid_method: (r.paidMethod as string | null) ?? null, paid_reference: (r.paidReference as string | null) ?? null, closed_reason: (r.closedReason as string | null) ?? null,
  file_name: (file?.originalFilename as string | undefined) ?? null, file_scan_status: (file?.scanStatus as string | undefined) ?? null, has_file: !!file?.storagePath,
  last_activity_at: r.lastActivityAt as string, created_at: r.createdAt as string,
});

/** One request for its owner or an administrator. Anyone else gets nothing. */
export async function homeworkRequest(store: Store, viewer: { id: string; role: string }, id: string) {
  const r = await store.get(`homeworkRequests/${id}`);
  if (!r || (viewer.role !== "admin" && r.buyerId !== viewer.id)) return null;
  const file = (await store.query({ collection: "homeworkUploads", where: [["requestId", id]], limit: 1 }))[0]?.data ?? null;
  return view(id, r, file);
}

export async function homeworkThread(store: Store, viewer: { id: string; role: string }, id: string) {
  const r = await store.get(`homeworkRequests/${id}`);
  if (!r || (viewer.role !== "admin" && r.buyerId !== viewer.id)) throw missing();
  const rows = await store.query({ collection: "homeworkMessages", where: [["requestId", id]], orderBy: ["seq", "asc"], limit: 500 });
  return rows.map((m) => ({
    id: idOf(m.path), from_admin: m.data.fromAdmin as boolean, kind: m.data.kind as string, body: (m.data.body as string | null) ?? null, amount_cents: (m.data.amountCents as number | null) ?? null,
    payment_method: (m.data.paymentMethod as string | null) ?? null, payment_reference: (m.data.paymentReference as string | null) ?? null, created_at: m.data.createdAt as string,
  }));
}

export async function buyerHomeworkList(store: Store, buyerId: string) {
  const rows = await store.query({ collection: "homeworkRequests", where: [["buyerId", buyerId]], orderBy: ["lastActivityAt", "desc"], limit: 100 });
  return rows.map((r) => ({
    id: idOf(r.path), status: r.data.status as string, due_at: r.data.dueAt as string, currency: r.data.currency as string, agreed_cents: (r.data.agreedCents as number | null) ?? null,
    awaiting_reply_from: r.data.awaitingReplyFrom as string, last_activity_at: r.data.lastActivityAt as string, created_at: r.data.createdAt as string, notes: ((r.data.notes as string | null) ?? "").slice(0, 160) || null,
  }));
}

export async function adminHomeworkList(store: Store, status?: string) {
  const rows = await store.query({ collection: "homeworkRequests", ...(status ? { where: [["status", status]] as [string, string][] } : {}), orderBy: ["lastActivityAt", "desc"], limit: 400 });
  const out: Awaited<ReturnType<typeof listRow>>[] = [];
  for (const r of rows) out.push(await listRow(store, r));
  const open = (s: string) => (s === "open" || s === "agreed" ? 1 : 0);
  return out
    .sort((a, b) => open(b.status) - open(a.status) || Number(b.awaiting_reply_from === "admin") - Number(a.awaiting_reply_from === "admin") || b.last_activity_at.localeCompare(a.last_activity_at))
    .slice(0, 200);
}
async function listRow(store: Store, r: { path: string; data: Doc }) {
  const offers = await store.query({ collection: "homeworkMessages", where: [["requestId", idOf(r.path)], ["kind", "offer"]], orderBy: ["seq", "desc"], limit: 1 });
  return {
    id: idOf(r.path), buyer_name: (r.data.buyerName as string) ?? "", status: r.data.status as string, due_at: r.data.dueAt as string, currency: r.data.currency as string,
    agreed_cents: (r.data.agreedCents as number | null) ?? null, latest_offer_cents: (offers[0]?.data.amountCents as number | undefined) ?? null, awaiting_reply_from: r.data.awaitingReplyFrom as string,
    last_activity_at: r.data.lastActivityAt as string, notes: ((r.data.notes as string | null) ?? "").slice(0, 160) || null,
  };
}

// ---------------------------------------------------------------------------
// Conversation
// ---------------------------------------------------------------------------

type Locked = { r: Doc; seq: number; told: boolean };
/** Reads the request as the person acting and checks its state. Every write waits until after this. */
async function lock(tx: Tx, id: string, actor: { id: string; side: Side }, allowed: string[], noticeKey: (r: Doc) => { to: string; key: string }): Promise<Locked> {
  const r = await tx.get(`homeworkRequests/${id}`);
  if (!r || (actor.side === "buyer" && r.buyerId !== actor.id)) throw missing();
  if (!allowed.includes(r.status as string)) throw conflict(`This request is ${r.status as string}. That is not possible now`);
  const n = noticeKey(r);
  return { r, seq: ((r.messageCount as number | undefined) ?? 0) + 1, told: (await tx.get(notificationPath(n.to, n.key))) !== null };
}
const bucket = (at: string) => Math.floor(ms(at) / (5 * MINUTE));

function say(tx: Tx, id: string, l: Locked, actor: { id: string; side: Side }, at: string, message: { kind: string; body?: string | null; amountCents?: number | null; method?: string | null; reference?: string | null }, patch: Doc, waitingOn: Side | null = null) {
  tx.create(`homeworkMessages/${newId()}`, { requestId: id, seq: l.seq, fromAdmin: actor.side === "admin", senderId: actor.id, kind: message.kind, body: message.body ?? null, amountCents: message.amountCents ?? null, paymentMethod: message.method ?? null, paymentReference: message.reference ?? null, createdAt: at });
  tx.update(`homeworkRequests/${id}`, { ...patch, messageCount: l.seq, lastActivityAt: at, ...(waitingOn ? { awaitingReplyFrom: waitingOn } : {}) });
}
function ping(tx: Tx, id: string, l: Locked, side: Side, what: string, at: string) {
  if (l.told) return;
  if (side === "admin") notify(tx, l.r.buyerId as string, "homework.reply", "Reply on your homework request", `${what} Open Homework help to see it.`, `homework-reply:${id}:${bucket(at)}`, at);
  else notifyAdmins(tx, "homework.message", "Homework request update", `${what} Open Homework help to reply.`, `homework-msg:${id}:${bucket(at)}`, at);
}
const other = (side: Side): Side => (side === "admin" ? "buyer" : "admin");
const pingKey = (side: Side, id: string, at: string) => (r: Doc) => ({ to: side === "admin" ? (r.buyerId as string) : "admins", key: side === "admin" ? `homework-reply:${id}:${bucket(at)}` : `homework-msg:${id}:${bucket(at)}` });

export async function sendMessage(deps: Deps, input: { id: string; actor: { id: string; side: Side }; body: string }) {
  const body = input.body.trim();
  if (body.length < 1 || body.length > 2000) throw invalid("Write a message of up to 2000 characters");
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const l = await lock(tx, input.id, input.actor, ["open", "agreed", "paid"], pingKey(input.actor.side, input.id, at));
    say(tx, input.id, l, input.actor, at, { kind: "text", body }, {}, other(input.actor.side));
    ping(tx, input.id, l, input.actor.side, "There is a new message.", at);
  });
}

export async function offerPrice(deps: Deps, input: { id: string; actor: { id: string; side: Side }; amountCents: number }) {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents < 100 || input.amountCents > 100_000_000) throw invalid("Enter a valid amount");
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const l = await lock(tx, input.id, input.actor, ["open"], pingKey(input.actor.side, input.id, at));
    say(tx, input.id, l, input.actor, at, { kind: "offer", amountCents: input.amountCents }, {}, other(input.actor.side));
    ping(tx, input.id, l, input.actor.side, "There is a new price offer.", at);
  });
}

export async function acceptPrice(deps: Deps, input: { id: string; actor: { id: string; side: Side } }) {
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const l = await lock(tx, input.id, input.actor, ["open"], pingKey(input.actor.side, input.id, at));
    const latest = (await tx.query({ collection: "homeworkMessages", where: [["requestId", input.id], ["kind", "offer"]], orderBy: ["seq", "desc"], limit: 1 }))[0]?.data;
    if (!latest) throw conflict("There is no price to accept yet");
    if ((latest.fromAdmin === true) === (input.actor.side === "admin")) throw conflict("Wait for the other side to answer your offer");
    const amount = latest.amountCents as number;
    const text = `${(amount / 100).toLocaleString("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${l.r.currency as string}`;
    say(tx, input.id, l, input.actor, at, { kind: "system", body: `Price agreed: ${text}. The client can now pay and report the payment here.` }, { status: "agreed", agreedCents: amount }, other(input.actor.side));
    ping(tx, input.id, l, input.actor.side, "The price was agreed.", at);
  });
}

function reference(value: string, what: string) {
  const text = value.trim();
  if (text.length < 4 || text.length > 100 || /\s/.test(text)) throw invalid(what);
  return text;
}
function method(value: string, message: string) {
  const text = value.trim();
  if (text.length < 2 || text.length > 40) throw invalid(message);
  return text;
}

export async function reportPayment(deps: Deps, input: { id: string; buyerId: string; method: string; reference: string; note?: string }) {
  const m = method(input.method, "Say how you paid, for example Binance Pay");
  const ref = reference(input.reference, "Enter the transaction or order ID, without spaces");
  const note = input.note?.trim() || null;
  if (note && note.length > 500) throw invalid("Keep the note to 500 characters");
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const l = await lock(tx, input.id, { id: input.buyerId, side: "buyer" }, ["agreed"], () => ({ to: "admins", key: `homework-pay:${input.id}` }));
    if (await isClaimed(tx, "homework-reference", ref, { caseInsensitive: true })) throw conflict("That transaction ID was already used");
    say(tx, input.id, l, { id: input.buyerId, side: "buyer" }, at, { kind: "payment", body: note, method: m, reference: ref }, { paymentClaimedAt: at }, "admin");
    if (!l.told) notifyAdmins(tx, "homework.payment_claimed", "Homework payment to check", `A client says they paid by ${m}. Check it, then confirm in Homework help.`, `homework-pay:${input.id}`, at);
  });
}

export async function confirmPayment(deps: Deps, input: { id: string; adminId: string; method: string; reference: string; note?: string }) {
  const m = method(input.method, "Enter the payment method");
  const ref = reference(input.reference, "Enter the transaction ID you checked, without spaces");
  const at = deps.now().toISOString();
  const actor = { id: input.adminId, side: "admin" as Side };
  await deps.store.transaction(async (tx) => {
    const l = await lock(tx, input.id, actor, ["agreed"], pingKey("admin", input.id, at));
    const claim = await prepareUnique(tx, "homework-reference", ref, { requestId: input.id }, "That transaction ID already confirmed another request", { caseInsensitive: true });
    claim.apply();
    const extra = input.note?.trim() ? ` ${input.note.trim()}` : "";
    say(tx, input.id, l, actor, at, { kind: "system", body: `Payment confirmed. Thank you. We will carry on with your homework.${extra}` },
      { status: "paid", paidAt: at, paidCents: l.r.agreedCents, paidMethod: m, paidReference: ref, confirmedBy: input.adminId }, "buyer");
    writeAudit(tx, { actorId: input.adminId, action: "homework.payment_confirmed", entityType: "homeworkRequests", entityId: input.id, subjectId: l.r.buyerId as string,
      details: { amount_cents: l.r.agreedCents as number, currency: l.r.currency as string, method: m, reference: ref, buyer_id: l.r.buyerId as string }, at });
    ping(tx, input.id, l, "admin", "Your payment was confirmed.", at);
  });
}

export async function closeRequest(deps: Deps, input: { id: string; actor: { id: string; side: Side }; reason?: string | null }) {
  const at = deps.now().toISOString();
  const why = input.reason?.trim().slice(0, 300) || null;
  await deps.store.transaction(async (tx) => {
    const l = await lock(tx, input.id, input.actor, ["open", "agreed"], pingKey(input.actor.side, input.id, at));
    const admin = input.actor.side === "admin";
    say(tx, input.id, l, input.actor, at, { kind: "system", body: `${admin ? "The team closed this request." : "The client cancelled this request."}${why ? ` ${why}` : ""}` },
      { status: "closed", closedReason: why ?? (admin ? "Closed by the team" : "Cancelled by the client") }, other(input.actor.side));
    // The database sets the wait back to the team for a close, then touches it; the touch wins.
    if (admin) ping(tx, input.id, l, "admin", "Your request was closed.", at);
  });
}

// ---------------------------------------------------------------------------
// Clean-up
// ---------------------------------------------------------------------------

/**
 * Requests quiet for 30 days lose their files, chat and notes; a paid request keeps its money
 * facts, an unpaid one is removed. Unattached uploads older than a day go too. A file that
 * cannot be removed leaves its record for the next run.
 */
export async function clearExpiredHomework(deps: HomeworkDeps, limit = 50): Promise<{ cleared: number; failed: number }> {
  const at = deps.now().toISOString();
  let cleared = 0;
  let failed = 0;
  const quiet = (await deps.store.query({ collection: "homeworkRequests", where: [["filesRemovedAt", null]], orderBy: ["lastActivityAt", "asc"], limit }))
    .filter((r) => ms(r.data.lastActivityAt) < ms(at) - RETENTION_DAYS * DAY);
  for (const r of quiet) {
    const id = idOf(r.path);
    const files = await deps.store.query({ collection: "homeworkUploads", where: [["requestId", id]] });
    try {
      for (const f of files) for (const p of [f.data.storagePath, f.data.incomingPath]) if (typeof p === "string" && p) await deps.objects.removeFile(p);
    } catch {
      failed += 1;
      continue;
    }
    await removeRows(deps.store, id, files.map((f) => f.path), r.data.status === "paid", at);
    cleared += 1;
  }
  const orphans = (await deps.store.query({ collection: "homeworkUploads", where: [["requestId", null]], orderBy: ["createdAt", "asc"], limit }))
    .filter((u) => ms(u.data.createdAt) < ms(at) - DAY);
  for (const u of orphans) {
    try {
      for (const p of [u.data.storagePath, u.data.incomingPath]) if (typeof p === "string" && p) await deps.objects.removeFile(p);
    } catch {
      failed += 1;
      continue;
    }
    await deps.store.transaction(async (tx) => { tx.delete(u.path); });
    cleared += 1;
  }
  return { cleared, failed };
}

async function removeRows(store: Store, id: string, uploadPaths: string[], paid: boolean, at: string) {
  for (;;) {
    const gone = await store.transaction(async (tx) => {
      const rows = await tx.query({ collection: "homeworkMessages", where: [["requestId", id]], limit: 200 });
      rows.forEach((m) => tx.delete(m.path));
      return rows.length;
    });
    if (gone < 200) break;
  }
  await store.transaction(async (tx) => {
    uploadPaths.forEach((p) => tx.delete(p));
    if (paid) tx.update(`homeworkRequests/${id}`, { notes: null, filesRemovedAt: at, messageCount: 0 });
    else tx.delete(`homeworkRequests/${id}`);
  });
}
