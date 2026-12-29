// Report upload, delivery, scanning and completion on the Store. Ports of
// register_report_upload, record_report_inspection, submit_reports, try_deliver,
// apply_report_scan, complete_order and the delivery views of
// 20261201000300_report_delivery.sql.
//
// Checkers' files reach the buyer only as a complete, clean set. Correcting
// reports after a buyer's claim belongs with the claims workflow and is not
// accepted here yet.

import { isReportKind, MAX_REPORT_BYTES, MAX_SCREENSHOT_BYTES, REPORT_KIND_LABEL, reportTypeFor, type ReportKind } from "@/features/reports/rules";
import type { ScanStatus } from "@/features/documents/scanner";
import { contentProblem } from "@/features/uploads/content";
import { processUpload, type UploadOutcome } from "@/features/uploads/process";
import { contactProblem } from "@/lib/contact-filter";
import { AppError } from "@/lib/errors";
import { writeAudit } from "@/lib/store/audit";
import { newId } from "@/lib/store/keys";
import type { ObjectStore } from "@/lib/object-store";
import type { Doc, Found, Store, Tx } from "@/lib/store/types";

import { claimEvent, STANDARD_CLAIM } from "./claim-core";
import { iso, kes, ms, nairobiTime, notify, notifyAdmins, ref, transition, type Deps } from "./engine";
import { prepareStartPaymentClock } from "./pay-later";

export const PROBLEM_MINUTES = 30;
export const UPLOADS_PER_HOUR = 40;
const MINUTE = 60_000;
const HOUR = 3_600_000;
const idOf = (path: string) => path.split("/").at(-1)!;
const conflict = (message: string) => new AppError("CONFLICT", message);
const invalid = (message: string) => new AppError("VALIDATION", message);
const label = (kind: string) => (kind === "ai_report" ? "AI report" : kind === "similarity_report" ? "plagiarism report" : "screenshot");

export type ReportDeps = Deps & { objects: ObjectStore };

async function requiredKinds(tx: Pick<Tx, "get">, order: Doc): Promise<string[]> {
  const type = await tx.get(`serviceTypes/${order.serviceTypeId as string}`);
  const kinds = new Set<string>((type?.requiredReportKinds as string[] | undefined) ?? []);
  if (order.requiresScreenshot) kinds.add("screenshot");
  return [...kinds].sort();
}

async function activeSeller(tx: Pick<Tx, "get">, sellerId: string): Promise<boolean> {
  return (await tx.get(`sellers/${sellerId}`))?.status === "active";
}

type Mode = { mode: "initial" } | { mode: "correction"; claim: Found };

/**
 * Whether the checker may hand in files now, and for what: the first delivery, or a
 * correction the buyer asked for within the checker's answer time. Reads only.
 */
async function modeOf(tx: Pick<Tx, "query">, orderId: string, order: Doc | null, sellerId: string, now: number): Promise<Mode> {
  if (!order || order.assignedSellerId !== sellerId) throw new AppError("NOT_FOUND", "This job is not yours");
  if (order.status === "assigned") {
    if (order.reportsSubmittedAt) throw conflict("Your reports are submitted and waiting for the security check");
    if (ms(order.uploadDueAt) <= now || ms(order.buyerDeadlineAt) <= now) throw conflict("The upload time has passed");
    return { mode: "initial" };
  }
  if (order.status === "delivered") {
    const claims = await tx.query({ collection: "claims", where: [["orderId", orderId]], limit: 100 });
    const claim = claims.find((c) =>
      c.data.sellerId === sellerId && STANDARD_CLAIM.includes(c.data.category as string) && c.data.status === "open"
      && !c.data.sellerAction && ms(c.data.sellerResponseDueAt) > now);
    if (claim) return { mode: "correction", claim };
  }
  throw conflict("This job is not accepting reports");
}

// ---------------------------------------------------------------------------
// Uploading one file
// ---------------------------------------------------------------------------
export async function registerReportUpload(
  deps: ReportDeps, input: { sellerId: string; orderId: string; kind: string; filename: string; sizeBytes: number },
): Promise<{ uploadId: string; uploadUrl: string; headers: Record<string, string> }> {
  if (!isReportKind(input.kind)) throw invalid("This order does not ask for that file");
  const mimeType = reportTypeFor(input.kind, input.filename);
  const max = input.kind === "screenshot" ? MAX_SCREENSHOT_BYTES : MAX_REPORT_BYTES;
  if (!mimeType || !Number.isInteger(input.sizeBytes) || input.sizeBytes < 1 || input.sizeBytes > max) {
    throw invalid(input.kind === "screenshot" ? "A screenshot must be a PNG or JPEG of 10 MB or less" : "A report must be a PDF of 25 MB or less");
  }
  const uploadId = newId();
  const incomingPath = `incoming/${input.sellerId}/${uploadId}`;
  await deps.store.transaction(async (tx) => {
    const now = deps.now();
    const [seller, order] = await Promise.all([activeSeller(tx, input.sellerId), tx.get(`orders/${input.orderId}`)]);
    if (!seller) throw new AppError("FORBIDDEN", "Your checker account is not active");
    await modeOf(tx, input.orderId, order, input.sellerId, now.getTime());
    if (!(await requiredKinds(tx, order!)).includes(input.kind)) throw invalid("This order does not ask for that file");
    const recent = await tx.query({ collection: "reportUploads", where: [["sellerId", input.sellerId]], orderBy: ["createdAt", "desc"], limit: UPLOADS_PER_HOUR });
    if (recent.filter((u) => now.getTime() - ms(u.data.createdAt) < HOUR).length >= UPLOADS_PER_HOUR) {
      throw new AppError("RATE_LIMITED", "Too many uploads. Try again in an hour");
    }
    tx.create(`reportUploads/${uploadId}`, {
      orderId: input.orderId, sellerId: input.sellerId, kind: input.kind, originalFilename: input.filename.slice(0, 255), mimeType,
      sizeBytes: input.sizeBytes, incomingPath, storagePath: null, sha256: null, scanStatus: "pending", scannedAt: null, status: "awaiting",
      rejectionReason: null, submittedAt: null, reportId: null, createdAt: now.toISOString(),
    });
  });
  const uploadUrl = await deps.objects.createUploadUrl(incomingPath, { mimeType, maxBytes: max });
  return { uploadId, uploadUrl, headers: { "content-type": mimeType, "x-goog-content-length-range": `0,${max}` } };
}

/** Judges and scans the bytes that arrived, then records the result. */
export async function completeReportUpload(
  deps: ReportDeps, sellerId: string, uploadId: string, scan?: (file: { bytes: Buffer; sha256: string }) => Promise<ScanStatus>,
): Promise<UploadOutcome> {
  const upload = await deps.store.get(`reportUploads/${uploadId}`);
  if (!upload || upload.sellerId !== sellerId) throw new AppError("NOT_FOUND", "Upload not found.");
  const settled = async (): Promise<UploadOutcome> => {
    const current = await deps.store.get(`reportUploads/${uploadId}`);
    return current?.status === "verified"
      ? { accepted: true, scanStatus: current.scanStatus as ScanStatus }
      : { accepted: false, reason: (current?.rejectionReason as string | null) ?? "This file was not accepted." };
  };
  if (upload.status !== "awaiting") return settled();
  return processUpload({
    bucket: deps.objects, id: uploadId, incomingPath: upload.incomingPath as string, sizeBytes: upload.sizeBytes as number,
    mimeType: upload.mimeType as string, contentProblem, scan,
    record: (result) =>
      deps.store.transaction(async (tx) => {
        const current = await tx.get(`reportUploads/${uploadId}`);
        if (!current || current.status !== "awaiting") return false;
        tx.update(`reportUploads/${uploadId}`, {
          status: result.accepted ? "verified" : "rejected", storagePath: result.accepted ? (result.storagePath ?? null) : null,
          sha256: result.sha256, scanStatus: result.scanStatus, scannedAt: result.scanStatus !== "pending" ? deps.now().toISOString() : null,
          rejectionReason: result.reason?.slice(0, 500) ?? null,
        });
        return true;
      }),
    settled,
  });
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------
type Context = { orderId: string; order: Doc; at: string; uploads: Found[]; existing: Found[]; claim?: Found | null; claimPatch?: Doc };

async function load(tx: Tx, orderId: string, order: Doc): Promise<Pick<Context, "uploads" | "existing">> {
  const sellerId = order.assignedSellerId as string;
  const [uploads, existing] = await Promise.all([
    tx.query({ collection: "reportUploads", where: [["orderId", orderId], ["sellerId", sellerId]], limit: 200 }),
    tx.query({ collection: "reports", where: [["orderId", orderId]], limit: 100 }),
  ]);
  return { uploads, existing };
}

/**
 * Turns a submitted set into the buyer's reports once every file is clean.
 * `uploads` are the checker's uploads as they will be after this transaction's
 * earlier writes. Returns what happened and the writes to make.
 */
function planDelivery(tx: Tx, ctx: Context, sellerActive: boolean): { outcome: "delivered" | "awaiting_scan" | "nothing"; apply(): void } {
  const none = { outcome: "nothing" as const, apply: () => undefined };
  const { order, orderId, at } = ctx;
  const correcting = order.status === "delivered";
  if (correcting) {
    if (!ctx.claim || ctx.claim.data.status !== "open" || ctx.claim.data.sellerAction !== "corrected" || !sellerActive) return none;
  } else if (order.status !== "assigned" || !order.reportsSubmittedAt || ms(order.buyerDeadlineAt) <= ms(at) || !sellerActive) return none;
  const submitted = ctx.uploads.filter((u) => u.data.status === "verified" && u.data.submittedAt);
  if (submitted.length === 0) return none;
  if (submitted.some((u) => u.data.scanStatus !== "clean")) return { outcome: "awaiting_scan", apply: () => undefined };

  const ends = iso(ms(at) + PROBLEM_MINUTES * MINUTE);
  const clock = correcting ? null : prepareStartPaymentClock(tx, orderId, order, at);
  const reference = ref(order.orderNumber);
  return {
    outcome: "delivered",
    apply: () => {
      for (const item of [...submitted].sort((a, b) => String(a.data.kind).localeCompare(String(b.data.kind)))) {
        const kind = item.data.kind as string;
        const before = ctx.existing.filter((r) => r.data.kind === kind);
        for (const old of before) if (!old.data.supersededAt) tx.update(old.path, { supersededAt: at });
        const reportId = newId();
        tx.create(`reports/${reportId}`, {
          orderId, sellerId: item.data.sellerId, kind, version: before.length + 1, storagePath: item.data.storagePath,
          originalFilename: item.data.originalFilename, mimeType: item.data.mimeType, sizeBytes: item.data.sizeBytes,
          sha256: item.data.sha256, scanStatus: item.data.scanStatus, scannedAt: item.data.scannedAt, supersededAt: null, createdAt: at,
        });
        tx.update(item.path, { status: "used", reportId });
      }
      if (!correcting) {
        transition(tx, orderId, order, "delivered", "Reports delivered", { deliveredAt: at, reviewEndsAt: ends }, at, null);
        clock!.apply();
        notify(tx, order.buyerId as string, "order.delivered", `Your reports for ${reference} are ready`,
          `Download them from the order. Report any problem by ${nairobiTime(ends)}. You have ${PROBLEM_MINUTES} minutes from delivery.`, `order-delivered:${orderId}`, at);
        notify(tx, order.assignedSellerId as string, "job.delivered", `Reports delivered for ${reference}`,
          `Your earning is recorded if no problem is reported by ${nairobiTime(ends)}.`, `job-delivered:${orderId}`, at);
        return;
      }
      // Corrected reports: the buyer gets a fresh review window to say if the problem remains.
      tx.update(`orders/${orderId}`, { reviewEndsAt: ends, updatedAt: at });
      tx.update(ctx.claim!.path, { ...(ctx.claimPatch ?? {}), status: "corrected" });
      claimEvent(tx, ctx.claim!.path.split("/")[1]!, "system", null, "Corrected reports delivered", null, at, 1);
      notify(tx, order.buyerId as string, "claim.corrected", `Corrected reports for ${reference}`,
        `Check them by ${nairobiTime(ends)}. If you do not report that the problem remains, the order completes.`, `claim-corrected:${ctx.claim!.path.split("/")[1]}:${at}`, at);
    },
  };
}

/** The checker hands in their files. Returns 'delivered', 'corrected', 'awaiting_scan' or 'reused_file'. */
export async function submitReports(
  deps: Deps, input: { sellerId: string; orderId: string; note?: string | null },
): Promise<"delivered" | "corrected" | "awaiting_scan" | "reused_file"> {
  const note = input.note?.trim() || null;
  if (note) {
    if (note.length > 1000) throw invalid("Use 1000 characters or fewer");
    const problem = contactProblem(note);
    if (problem) throw invalid(`Remove ${problem} from your note`);
  }
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const [sellerActive, order] = await Promise.all([activeSeller(tx, input.sellerId), tx.get(`orders/${input.orderId}`)]);
    if (!sellerActive) throw new AppError("FORBIDDEN", "Your checker account is not active");
    const mode = await modeOf(tx, input.orderId, order, input.sellerId, ms(at));
    const required = await requiredKinds(tx, order!);
    const { uploads, existing } = await load(tx, input.orderId, order!);
    const current = existing.filter((r) => !r.data.supersededAt);

    // The newest usable upload of each required kind.
    const chosen = new Map<string, Found>();
    for (const u of [...uploads].sort((a, b) => String(b.data.createdAt).localeCompare(String(a.data.createdAt)) || idOf(b.path).localeCompare(idOf(a.path)))) {
      const kind = u.data.kind as string;
      if (required.includes(kind) && !chosen.has(kind) && u.data.status === "verified" && !u.data.submittedAt && u.data.scanStatus !== "infected") chosen.set(kind, u);
    }
    if (mode.mode === "initial") {
      const missing = required.filter((k) => !chosen.has(k));
      if (missing.length > 0) throw invalid(`Add every required file first. Missing: ${missing.map(label).join(", ")}`);
    } else if (chosen.size === 0) throw invalid("Upload at least one corrected file first");

    // The set as the buyer would receive it: new files, and delivered ones that stay.
    const finalHashes = required.map((k) => (chosen.get(k)?.data.sha256 ?? current.find((r) => r.data.kind === k)?.data.sha256) as string | undefined).filter((h): h is string => !!h);
    if (new Set(finalHashes).size !== finalHashes.length) throw invalid("Each report must be a different file");
    const hashes = [...chosen.values()].map((u) => u.data.sha256 as string);
    const documents = await tx.query({ collection: "documents", where: [["orderId", input.orderId]], limit: 20 });
    if (documents.some((d) => hashes.includes(d.data.sha256 as string))) throw invalid("One file is the buyer's own document, not a report");
    if (current.some((r) => chosen.get(r.data.kind as string)?.data.sha256 === r.data.sha256)) throw invalid("A corrected file is the same as the one already delivered");
    let reused = false;
    for (const hash of hashes) {
      const [reports, others] = await Promise.all([
        tx.query({ collection: "reports", where: [["sha256", hash]], limit: 5 }),
        tx.query({ collection: "reportUploads", where: [["sha256", hash]], limit: 10 }),
      ]);
      if (reports.some((r) => r.data.orderId !== input.orderId) || others.some((o) => o.data.orderId !== input.orderId && o.data.submittedAt)) reused = true;
    }
    if (reused) {
      // Returned rather than raised, so that the attempt is recorded.
      writeAudit(tx, { actorId: input.sellerId, action: "report.reused_file_refused", entityType: "orders", entityId: input.orderId, details: { sellerId: input.sellerId }, at });
      notifyAdmins(tx, "report.reused", `A reused report file was refused on ${ref(order!.orderNumber)}`,
        "The checker submitted a file already submitted for another order.", `report-reused:${input.orderId}:${at}`, at);
      return "reused_file";
    }

    // Writes. Older uploads must not slip into a later submission.
    const chosenPaths = new Set([...chosen.values()].map((u) => u.path));
    const after = uploads.map((u) => {
      if (chosenPaths.has(u.path)) return { path: u.path, data: { ...u.data, submittedAt: at } };
      if (u.data.status === "verified" && !u.data.submittedAt) return { path: u.path, data: { ...u.data, status: "rejected" } };
      return u;
    });
    for (const u of uploads) {
      if (chosenPaths.has(u.path)) tx.update(u.path, { submittedAt: at });
      else if (u.data.status === "verified" && !u.data.submittedAt) tx.update(u.path, { status: "rejected", rejectionReason: "Replaced by a later upload" });
    }

    if (mode.mode === "initial") {
      const submittedOrder = { ...order!, reportsSubmittedAt: at };
      const plan = planDelivery(tx, { orderId: input.orderId, order: submittedOrder, at, uploads: after, existing }, sellerActive);
      // One write to the order carries both the submission time and the delivery.
      tx.update(`orders/${input.orderId}`, plan.outcome === "delivered" ? { reportsSubmittedAt: at, sellerNote: note } : { reportsSubmittedAt: at, sellerNote: note, updatedAt: at });
      plan.apply();
      if (plan.outcome === "awaiting_scan") {
        notifyAdmins(tx, "report.scan_needed", `Reports for ${ref(order!.orderNumber)} need a security scan`,
          "They reach the buyer once every file passes. Open Scans.", `report-scan:${input.orderId}:${[...chosenPaths].map(idOf).join(",")}`, at);
      }
      return plan.outcome === "delivered" ? "delivered" : "awaiting_scan";
    }

    const claimId = mode.claim.path.split("/")[1]!;
    const claimPatch = { sellerAction: "corrected", sellerRespondedAt: at, sellerResponse: note };
    const claimed = { path: mode.claim.path, data: { ...mode.claim.data, ...claimPatch } };
    claimEvent(tx, claimId, "seller", input.sellerId, "Sent corrected reports", note, at, 0);
    const plan = planDelivery(tx, { orderId: input.orderId, order: order!, at, uploads: after, existing, claim: claimed, claimPatch }, sellerActive);
    if (plan.outcome === "delivered") plan.apply();
    else {
      tx.update(mode.claim.path, claimPatch);
      notifyAdmins(tx, "report.scan_needed", `Corrected reports for ${ref(order!.orderNumber)} need a security scan`,
        "They reach the buyer once every file passes. Open Scans.", `report-scan:${input.orderId}:${[...chosenPaths].map(idOf).join(",")}`, at);
    }
    return plan.outcome === "delivered" ? "corrected" : "awaiting_scan";
  });
}

/**
 * Records a scan result for a submitted report file and delivers if that completes
 * the set. A failed file goes back to the checker with the rest of the set.
 */
export async function applyReportScan(deps: Deps, uploadId: string, status: ScanStatus): Promise<"rejected" | "awaiting_scan" | "delivered" | "nothing"> {
  if (status === "pending") throw invalid("Give a scan result");
  return deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const upload = await tx.get(`reportUploads/${uploadId}`);
    if (!upload) throw new AppError("NOT_FOUND", "Upload not found");
    const order = await tx.get(`orders/${upload.orderId as string}`);
    if (upload.status !== "verified" || !["pending", "failed"].includes(upload.scanStatus as string)) throw conflict("This file has no scan outstanding");
    if (!order) throw new AppError("NOT_FOUND", "Order not found");
    const sellerId = order.assignedSellerId as string | null;
    const sellerActive = sellerId ? await activeSeller(tx, sellerId) : false;
    const { uploads, existing } = sellerId ? await load(tx, upload.orderId as string, order) : { uploads: [], existing: [] };
    const claims = order.status === "delivered" ? await tx.query({ collection: "claims", where: [["orderId", upload.orderId as string]], limit: 100 }) : [];
    const correcting = claims.find((c) => c.data.sellerId === sellerId && c.data.status === "open" && c.data.sellerAction === "corrected" && STANDARD_CLAIM.includes(c.data.category as string)) ?? null;

    if (status === "infected") {
      tx.update(`reportUploads/${uploadId}`, { scanStatus: "infected", scannedAt: at, status: "rejected", submittedAt: null, rejectionReason: "This file failed the security scan" });
      if (upload.submittedAt && sellerId === upload.sellerId) {
        // The rest of the set goes back to the checker.
        for (const u of uploads) if (u.path !== `reportUploads/${uploadId}` && u.data.status === "verified" && u.data.submittedAt) tx.update(u.path, { submittedAt: null });
        if (order.status === "assigned") tx.update(`orders/${upload.orderId as string}`, { reportsSubmittedAt: null, updatedAt: at });
        else if (correcting) tx.update(correcting.path, { sellerAction: null, sellerRespondedAt: null });
        notify(tx, upload.sellerId as string, "report.infected", `A file for ${ref(order.orderNumber)} failed the security scan`,
          `Upload a clean ${label(upload.kind as string)} and submit again before your time runs out.`, `report-infected:${uploadId}`, at);
      }
      return "rejected";
    }
    tx.update(`reportUploads/${uploadId}`, { scanStatus: status, scannedAt: at });
    if (status !== "clean") return "awaiting_scan";
    const after = uploads.map((u) => (u.path === `reportUploads/${uploadId}` ? { path: u.path, data: { ...u.data, scanStatus: "clean" } } : u));
    const plan = planDelivery(tx, { orderId: upload.orderId as string, order, at, uploads: after, existing, claim: correcting }, sellerActive);
    plan.apply();
    return plan.outcome === "delivered" ? "delivered" : plan.outcome === "awaiting_scan" ? "awaiting_scan" : "nothing";
  });
}

/** The administrator's own scan, while no scanner is connected. Final, like an automatic result. */
export async function adminRecordReportScan(deps: Deps, input: { adminId: string; uploadId: string; clean: boolean; note: string }) {
  const note = input.note.trim();
  if (note.length < 5) throw invalid("Give a reason of at least 5 characters");
  if (note.length > 500) throw invalid("Use 500 characters or fewer");
  const outcome = await applyReportScan(deps, input.uploadId, input.clean ? "clean" : "infected");
  await deps.store.transaction(async (tx) => {
    writeAudit(tx, { actorId: input.adminId, action: "report.scan_recorded", entityType: "reportUploads", entityId: input.uploadId, details: { note, result: input.clean ? "clean" : "infected" }, at: deps.now().toISOString() });
  });
  return outcome;
}

/** The administrator's scan of a buyer's document. */
export async function adminRecordDocumentScan(deps: Deps, input: { adminId: string; documentId: string; clean: boolean; note: string }): Promise<void> {
  const note = input.note.trim();
  if (note.length < 5) throw invalid("Give a reason of at least 5 characters");
  if (note.length > 500) throw invalid("Use 500 characters or fewer");
  await deps.store.transaction(async (tx) => {
    const at = deps.now().toISOString();
    const doc = await tx.get(`documents/${input.documentId}`);
    if (!doc || doc.deletedAt || !["pending", "failed"].includes(doc.scanStatus as string)) throw conflict("This document has no scan outstanding");
    tx.update(`documents/${input.documentId}`, { scanStatus: input.clean ? "clean" : "infected", scannedAt: at });
    writeAudit(tx, { actorId: input.adminId, action: "document.scan_recorded", entityType: "documents", entityId: input.documentId, details: { orderId: doc.orderId as string, note, result: input.clean ? "clean" : "infected" }, at });
  });
}

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------
/**
 * Completes a delivered order and records what the checker earned, whether or not
 * the buyer has paid. The caller has read the order and decided that nothing about
 * the reports is still open; `held` says a serious claim is under review.
 */
export function prepareCompleteOrder(
  tx: Tx, orderId: string, order: Doc, assignment: Found | null, held: boolean, reason: string, at: string,
): { apply(): void } {
  return {
    apply: () => {
      transition(tx, orderId, order, "completed", reason, { completedAt: at }, at, null);
      const reference = ref(order.orderNumber);
      if (assignment) {
        const amount = assignment.data.agreedRateKesCents as number;
        tx.create(`sellerEarnings/${orderId}`, {
          sellerId: assignment.data.sellerId, orderId, amountKesCents: amount, status: held ? "held" : "payable",
          holdReason: held ? "A serious claim on this order is under review" : null, createdAt: at, payoutId: null,
        });
        notify(tx, assignment.data.sellerId as string, "job.completed", `${reference} is complete`,
          `${kes(amount)}${held ? " is recorded and held while a claim is reviewed." : " was added to your earnings."}`, `job-completed:${orderId}`, at);
      }
      notify(tx, order.buyerId as string, "order.completed", `${reference} is complete`, "The time to report a problem with the reports has ended.", `order-completed:${orderId}`, at);
    },
  };
}

// ---------------------------------------------------------------------------
// Downloads
// ---------------------------------------------------------------------------
export type Who = { uid: string; role: "buyer" | "seller" | "admin" };

/** A delivered report for its buyer: only once delivered, current and clean. */
export async function reportForDownload(deps: Deps, who: Who, orderId: string, reportId: string) {
  const [order, report] = await Promise.all([deps.store.get(`orders/${orderId}`), deps.store.get(`reports/${reportId}`)]);
  if (!order || !report || report.orderId !== orderId) return null;
  if (who.role === "buyer" && order.buyerId !== who.uid) return null;
  if (who.role === "seller") return null;
  if (who.role === "buyer" && (!["delivered", "completed"].includes(order.status as string) || report.supersededAt || report.scanStatus !== "clean" || report.sellerId !== order.assignedSellerId)) return null;
  const mime = report.mimeType as string;
  const extension = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
  const kind = report.kind as ReportKind;
  return {
    storagePath: report.storagePath as string,
    name: `${ref(order.orderNumber)}-${REPORT_KIND_LABEL[kind].toLowerCase().replace(/\s+/g, "-")}.${extension}`,
    infected: report.scanStatus === "infected",
  };
}

// ---------------------------------------------------------------------------
// Views, in the shape of the Supabase functions
// ---------------------------------------------------------------------------
export async function buyerOrderReports(store: Store, buyerId: string, orderId: string) {
  const order = await store.get(`orders/${orderId}`);
  if (!order || order.buyerId !== buyerId || !["delivered", "completed"].includes(order.status as string)) return [];
  const found = await store.query({ collection: "reports", where: [["orderId", orderId]], limit: 50 });
  return found
    .filter((r) => !r.data.supersededAt && r.data.scanStatus === "clean" && r.data.sellerId === order.assignedSellerId)
    .sort((a, b) => String(a.data.kind).localeCompare(String(b.data.kind)))
    .map((r) => ({
      report_id: idOf(r.path), order_number: order.orderNumber as number, kind: r.data.kind as string, version: r.data.version as number,
      mime_type: r.data.mimeType as string, size_bytes: r.data.sizeBytes as number, delivered_at: r.data.createdAt as string, storage_path: r.data.storagePath as string,
    }));
}

export async function sellerReportFiles(store: Store, sellerId: string, orderId: string) {
  const [order, seller] = await Promise.all([store.get(`orders/${orderId}`), store.get(`sellers/${sellerId}`)]);
  if (!order || order.assignedSellerId !== sellerId || seller?.status !== "active" || !["assigned", "delivered", "completed"].includes(order.status as string)) return [];
  const [uploads, reports] = await Promise.all([
    store.query({ collection: "reportUploads", where: [["orderId", orderId], ["sellerId", sellerId]], limit: 60 }),
    store.query({ collection: "reports", where: [["orderId", orderId]], limit: 50 }),
  ]);
  return uploads
    .sort((a, b) => String(a.data.kind).localeCompare(String(b.data.kind)) || String(b.data.createdAt).localeCompare(String(a.data.createdAt)))
    .map((u) => {
      const report = u.data.reportId ? reports.find((r) => idOf(r.path) === u.data.reportId && !r.data.supersededAt) : undefined;
      return {
        upload_id: idOf(u.path), kind: u.data.kind as string, filename: u.data.originalFilename as string, size_bytes: u.data.sizeBytes as number,
        status: u.data.status as string, scan_status: u.data.scanStatus as string, rejection_reason: (u.data.rejectionReason as string | null) ?? null,
        submitted_at: (u.data.submittedAt as string | null) ?? null, delivered_at: (report?.data.createdAt as string | undefined) ?? null,
        version: (report?.data.version as number | undefined) ?? null, uploaded_at: u.data.createdAt as string,
      };
    });
}

export async function sellerJobs(store: Store, sellerId: string, orderId?: string) {
  const seller = await store.get(`sellers/${sellerId}`);
  const working = seller?.status === "active";
  const found = await store.query({ collection: "assignments", where: [["sellerId", sellerId], ...(orderId ? ([["orderId", orderId]] as const) : [])], limit: 200 });
  type JobRow = {
    assignment_id: string; order_id: string; order_number: number; service_name: string; required_reports: string[]; requires_screenshot: boolean;
    evidence_note: string | null; rate_kes_cents: number; assigned_at: string; upload_due_at: string; released_at: string | null;
    release_reason: string | null; order_status: string | null; buyer_deadline_at: string | null; delivered_at: string | null;
    reports_submitted_at: string | null; review_ends_at: string | null; completed_at: string | null; claim_status: string | null;
  };
  const rows: JobRow[] = [];
  for (const a of found) {
    const order = await store.get(`orders/${a.data.orderId as string}`);
    if (!order) continue;
    const type = await store.get(`serviceTypes/${order.serviceTypeId as string}`);
    const live = !a.data.releasedAt;
    const claims = await store.query({ collection: "claims", where: [["orderId", a.data.orderId as string], ["sellerId", sellerId]], limit: 20 });
    const open = claims.filter((c) => ["open", "seller_responded", "escalated", "corrected"].includes(c.data.status as string)).sort((x, y) => Number(y.data.status === "open") - Number(x.data.status === "open"))[0];
    rows.push({
      assignment_id: idOf(a.path), order_id: a.data.orderId as string, order_number: order.orderNumber as number, service_name: (type?.name as string) ?? "",
      required_reports: ((type?.requiredReportKinds as string[]) ?? []), requires_screenshot: order.requiresScreenshot === true,
      evidence_note: live && working && ["assigned", "delivered"].includes(order.status as string) ? ((order.evidenceNote as string | null) ?? null) : null,
      rate_kes_cents: a.data.agreedRateKesCents as number, assigned_at: a.data.createdAt as string, upload_due_at: a.data.uploadDueAt as string,
      released_at: (a.data.releasedAt as string | null) ?? null, release_reason: (a.data.releaseReason as string | null) ?? null,
      order_status: live ? (order.status as string) : null, buyer_deadline_at: live ? (order.buyerDeadlineAt as string) : null,
      delivered_at: live ? ((order.deliveredAt as string | null) ?? null) : null, reports_submitted_at: live ? ((order.reportsSubmittedAt as string | null) ?? null) : null,
      review_ends_at: live ? ((order.reviewEndsAt as string | null) ?? null) : null, completed_at: live ? ((order.completedAt as string | null) ?? null) : null,
      claim_status: (open?.data.status as string | undefined) ?? null,
    });
  }
  const active = (r: JobRow) => !r.released_at && ["assigned", "delivered"].includes(r.order_status ?? "");
  return rows
    .sort((x, y) => Number(active(y)) - Number(active(x)) || (active(x) && x.order_status === "assigned" ? x.upload_due_at.localeCompare(y.upload_due_at) : 0) || y.assigned_at.localeCompare(x.assigned_at))
    .slice(0, 50);
}

/** Every order still being worked, with the facts needed to spot trouble. */
export async function adminOrderQueue(store: Store) {
  const all: Found[] = [];
  for (const status of ["awaiting_payment", "available", "assigned"]) all.push(...(await store.query({ collection: "orders", where: [["status", status]], limit: 300 })));
  const rows = [];
  for (const o of all) {
    const id = idOf(o.path);
    const [type, buyer, seller, docs, pending] = await Promise.all([
      store.get(`serviceTypes/${o.data.serviceTypeId as string}`), store.get(`users/${o.data.buyerId as string}`),
      o.data.assignedSellerId ? store.get(`users/${o.data.assignedSellerId as string}`) : null,
      store.query({ collection: "documents", where: [["orderId", id]], limit: 20 }),
      store.query({ collection: "payments", where: [["orderId", id], ["status", "pending"]], limit: 1 }),
    ]);
    const scans = docs.filter((d) => !d.data.deletedAt).map((d) => d.data.scanStatus as string);
    const document_scan = ["infected", "failed", "pending", "clean"].find((s) => scans.includes(s)) ?? "none";
    rows.push({
      order_id: id, order_number: o.data.orderNumber as number, status: o.data.status as string, service_name: (type?.name as string) ?? "", buyer_name: (buyer?.fullName as string) ?? "",
      seller_id: (o.data.assignedSellerId as string | null) ?? null, seller_name: (seller?.fullName as string | undefined) ?? null, buyer_deadline_at: o.data.buyerDeadlineAt as string,
      upload_due_at: (o.data.uploadDueAt as string | null) ?? null, document_scan, payment_pending: pending.length > 0, free_checkers: null as number | null,
      reports_submitted: !!o.data.reportsSubmittedAt,
    });
  }
  return rows.sort((a, b) => Number(a.status === "awaiting_payment") - Number(b.status === "awaiting_payment") || a.buyer_deadline_at.localeCompare(b.buyer_deadline_at) || a.order_number - b.order_number).slice(0, 500);
}

/** Files waiting for the administrator's scan. */
export async function adminPendingScans(store: Store) {
  const rows: { kind: string; item_id: string; order_id: string; order_number: number; original_filename: string; size_bytes: number; waiting_since: string }[] = [];
  const add = async (kind: string, found: Found[], since: (d: Doc) => string) => {
    for (const f of found) {
      const order = await store.get(`orders/${f.data.orderId as string}`);
      rows.push({ kind, item_id: idOf(f.path), order_id: f.data.orderId as string, order_number: (order?.orderNumber as number) ?? 0, original_filename: f.data.originalFilename as string, size_bytes: f.data.sizeBytes as number, waiting_since: since(f.data) });
    }
  };
  for (const scan of ["pending", "failed"]) {
    await add("document", (await store.query({ collection: "documents", where: [["scanStatus", scan]], limit: 200 })).filter((d) => !d.data.deletedAt), (d) => d.createdAt as string);
    await add("report", (await store.query({ collection: "reportUploads", where: [["status", "verified"], ["scanStatus", scan]], limit: 200 })).filter((u) => u.data.submittedAt), (d) => d.submittedAt as string);
    await add("chat", await store.query({ collection: "chatUploads", where: [["status", "used"], ["scanStatus", scan]], limit: 200 }), (d) => d.createdAt as string);
  }
  return rows.sort((a, b) => a.waiting_since.localeCompare(b.waiting_since) || a.item_id.localeCompare(b.item_id)).slice(0, 200);
}

/** Where to fetch a file the administrator needs to scan or inspect. Recorded. */
export async function adminScanFile(deps: Deps, adminId: string, kind: string, itemId: string) {
  const collection = kind === "document" ? "documents" : kind === "report" ? "reportUploads" : kind === "chat" ? "chatUploads" : null;
  if (!collection) return null;
  return deps.store.transaction(async (tx) => {
    const item = await tx.get(`${collection}/${itemId}`);
    if (!item) return null;
    writeAudit(tx, { actorId: adminId, action: "file.inspected", entityType: "orders", entityId: item.orderId as string, details: { kind, itemId }, at: deps.now().toISOString() });
    return { storage_path: item.storagePath as string, mime_type: item.mimeType as string, original_filename: item.originalFilename as string };
  });
}
