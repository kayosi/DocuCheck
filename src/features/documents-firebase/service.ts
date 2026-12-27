// Document upload, scan results and download rules on the Store and an
// ObjectStore. The port of register_upload, record_upload_inspection,
// record_document_scan and the three "may this person have this file" rules.

import { cleanFilename, documentTypeFor, fileProblem, MAX_DOCUMENT_BYTES, downloadName } from "@/features/documents/rules";
import type { ScanStatus } from "@/features/documents/scanner";
import { contentProblem } from "@/features/uploads/content";
import { processUpload, type UploadOutcome } from "@/features/uploads/process";
import { AppError } from "@/lib/errors";
import { newId } from "@/lib/store/keys";
import type { ObjectStore } from "@/lib/object-store";
import type { Store } from "@/lib/store/types";

export type Deps = { store: Store; objects: ObjectStore; now: () => Date };

const HOUR = 3_600_000;
export const UPLOADS_PER_HOUR = 20;
export const UPLOAD_VALID_MS = 2 * HOUR;

export type UploadTicket = {
  uploadId: string;
  uploadUrl: string;
  /** What the browser must send with the file. */
  headers: Record<string, string>;
};

export async function registerUpload(
  deps: Deps,
  input: { buyerId: string; filename: string; sizeBytes: number },
): Promise<UploadTicket> {
  const name = cleanFilename(input.filename);
  const problem = fileProblem(name, input.sizeBytes);
  if (problem) throw new AppError("VALIDATION", problem);
  const mimeType = documentTypeFor(name)!;

  const uploadId = newId();
  const incomingPath = `incoming/${input.buyerId}/${uploadId}`;
  await deps.store.transaction(async (tx) => {
    const now = deps.now();
    const recent = await tx.query({
      collection: "uploads",
      where: [["buyerId", input.buyerId]],
      orderBy: ["createdAt", "desc"],
      limit: UPLOADS_PER_HOUR,
    });
    const inLastHour = recent.filter((u) => now.getTime() - new Date(u.data.createdAt as string).getTime() < HOUR);
    if (inLastHour.length >= UPLOADS_PER_HOUR) {
      throw new AppError("RATE_LIMITED", "Too many uploads. Try again in an hour");
    }
    tx.create(`uploads/${uploadId}`, {
      buyerId: input.buyerId,
      originalFilename: name,
      mimeType,
      sizeBytes: input.sizeBytes,
      incomingPath,
      status: "awaiting",
      storagePath: null,
      sha256: null,
      scanStatus: "pending",
      scannedAt: null,
      rejectionReason: null,
      orderId: null,
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + UPLOAD_VALID_MS).toISOString(),
    });
  });
  const uploadUrl = await deps.objects.createUploadUrl(incomingPath, { mimeType, maxBytes: MAX_DOCUMENT_BYTES });
  return {
    uploadId,
    uploadUrl,
    headers: { "content-type": mimeType, "x-goog-content-length-range": `0,${MAX_DOCUMENT_BYTES}` },
  };
}

/** Judges and scans the bytes that arrived, then records the result. */
export async function completeUpload(deps: Deps, buyerId: string, uploadId: string, scan: (file: { bytes: Buffer; sha256: string }) => Promise<ScanStatus>): Promise<UploadOutcome> {
  const upload = await deps.store.get(`uploads/${uploadId}`);
  if (!upload || upload.buyerId !== buyerId) throw new AppError("NOT_FOUND", "Upload not found.");

  const settled = async (): Promise<UploadOutcome> => {
    const now = await deps.store.get(`uploads/${uploadId}`);
    return now?.status === "verified"
      ? { accepted: true, scanStatus: now.scanStatus as ScanStatus }
      : { accepted: false, reason: (now?.rejectionReason as string | null) ?? "This file was not accepted." };
  };
  if (upload.status !== "awaiting") return settled();

  return processUpload({
    bucket: deps.objects,
    id: uploadId,
    incomingPath: upload.incomingPath as string,
    sizeBytes: upload.sizeBytes as number,
    mimeType: upload.mimeType as string,
    contentProblem,
    scan,
    record: (result) =>
      deps.store.transaction(async (tx) => {
        const current = await tx.get(`uploads/${uploadId}`);
        if (!current || current.status !== "awaiting") return false;
        tx.update(`uploads/${uploadId}`, {
          status: result.accepted ? "verified" : "rejected",
          storagePath: result.accepted ? (result.storagePath ?? null) : null,
          sha256: result.sha256,
          scanStatus: result.scanStatus,
          scannedAt: result.scanStatus !== "pending" ? deps.now().toISOString() : null,
          rejectionReason: result.reason?.slice(0, 500) ?? null,
        });
        return true;
      }),
    settled,
  });
}

/** A scanner that reports after the order exists. Clean and infected are final. */
export async function recordDocumentScan(deps: Deps, documentId: string, status: ScanStatus): Promise<void> {
  if (status === "pending") throw new AppError("VALIDATION", "A scan result is required");
  await deps.store.transaction(async (tx) => {
    const doc = await tx.get(`documents/${documentId}`);
    if (!doc || (doc.scanStatus !== "pending" && doc.scanStatus !== "failed")) {
      throw new AppError("CONFLICT", "This document has no scan outstanding");
    }
    tx.update(`documents/${documentId}`, { scanStatus: status, scannedAt: deps.now().toISOString() });
  });
}

// ---------------------------------------------------------------------------
// Who may download
// ---------------------------------------------------------------------------
export type Requester = { uid: string; role: "buyer" | "seller" | "admin" };
export type DownloadFile = { storagePath: string; name: string; infected: boolean };

/**
 * The file a person may download, or null for every other case (missing, not
 * theirs, wrong time) so a guess reveals nothing.
 *  - the buyer: their own order's files, whatever their status
 *  - the assigned checker: clean files, from booking until the upload time passes,
 *    and again once the report is delivered
 *  - an administrator: everything
 */
export async function documentForDownload(deps: Deps, who: Requester, documentId: string): Promise<DownloadFile | null> {
  const doc = await deps.store.get(`documents/${documentId}`);
  if (!doc || doc.deletedAt) return null;
  const order = await deps.store.get(`orders/${doc.orderId as string}`);
  if (!order) return null;

  if (who.role === "buyer" && order.buyerId !== who.uid) return null;
  if (who.role === "seller") {
    const seller = await deps.store.get(`sellers/${who.uid}`);
    const live =
      order.status === "delivered" ||
      (order.status === "assigned" && new Date(order.uploadDueAt as string).getTime() > deps.now().getTime());
    if (!seller || seller.status !== "active" || order.assignedSellerId !== who.uid || !live || doc.scanStatus !== "clean") {
      return null;
    }
  }
  const reference = `DC-${order.orderNumber as number}`;
  return {
    storagePath: doc.storagePath as string,
    name: downloadName(reference, doc.originalFilename as string),
    infected: doc.scanStatus === "infected",
  };
}

export async function downloadUrl(deps: Deps, who: Requester, documentId: string): Promise<{ url: string } | { blocked: "infected" } | null> {
  const file = await documentForDownload(deps, who, documentId);
  if (!file) return null;
  if (file.infected) return { blocked: "infected" };
  return { url: await deps.objects.createDownloadUrl(file.storagePath, file.name) };
}

