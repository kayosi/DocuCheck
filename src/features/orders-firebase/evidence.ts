// Payment screenshots on the Store and Cloud Storage. Port of register_evidence_upload,
// the screenshot half of submit_payment, and the evidence lookups of the administrator's
// payment page.
//
// A screenshot is supporting evidence only. It never verifies a payment: that needs a
// trusted record (see payments.ts). An upload is private to its buyer until it is attached
// to a payment, after which only administrators can download it.

import type { ScanStatus } from "@/features/documents/scanner";
import { evidenceContentProblem } from "@/features/payments/evidence-inspect";
import { evidenceProblem, evidenceTypeFor, MAX_EVIDENCE_BYTES, type EvidenceMimeType } from "@/features/payments/rules";
import { processUpload, type UploadOutcome } from "@/features/uploads/process";
import { AppError } from "@/lib/errors";
import type { ObjectStore } from "@/lib/object-store";
import { newId } from "@/lib/store/keys";
import type { Doc, Store } from "@/lib/store/types";

import { ms, type Deps } from "./engine";

const HOUR = 3_600_000;
export const EVIDENCE_UPLOADS_PER_HOUR = 20;
/** A verified screenshot can be attached to a payment for this long. */
export const EVIDENCE_VALID_MS = 24 * HOUR;

export type EvidenceDeps = Deps & { objects: ObjectStore };

export async function registerEvidenceUpload(
  deps: EvidenceDeps, input: { buyerId: string; orderId: string; filename: string; sizeBytes: number },
): Promise<{ uploadId: string; uploadUrl: string; headers: Record<string, string> }> {
  const problem = evidenceProblem(input.filename, input.sizeBytes);
  const mimeType = evidenceTypeFor(input.filename);
  if (problem || !mimeType) throw new AppError("VALIDATION", problem ?? "Choose a PNG, JPEG or PDF file.");
  const uploadId = newId();
  const incomingPath = `incoming/${input.buyerId}/${uploadId}`;
  const at = deps.now().toISOString();
  await deps.store.transaction(async (tx) => {
    const order = await tx.get(`orders/${input.orderId}`);
    const charge = order?.charge as { settledAt: string | null; voidedAt: string | null } | null | undefined;
    if (!order || order.buyerId !== input.buyerId || order.status === "cancelled" || !charge || charge.settledAt || charge.voidedAt) {
      throw new AppError("CONFLICT", "This order is not awaiting a payment");
    }
    const recent = await tx.query({ collection: "paymentEvidence", where: [["buyerId", input.buyerId]], orderBy: ["createdAt", "desc"], limit: EVIDENCE_UPLOADS_PER_HOUR });
    if (recent.filter((u) => ms(at) - ms(u.data.createdAt) < HOUR).length >= EVIDENCE_UPLOADS_PER_HOUR) {
      throw new AppError("RATE_LIMITED", "Too many uploads. Try again in an hour");
    }
    tx.create(`paymentEvidence/${uploadId}`, {
      buyerId: input.buyerId, orderId: input.orderId, mimeType, sizeBytes: input.sizeBytes, incomingPath, storagePath: null, sha256: null,
      scanStatus: "pending", status: "awaiting", rejectionReason: null, paymentId: null, createdAt: at, expiresAt: new Date(ms(at) + EVIDENCE_VALID_MS).toISOString(),
    });
  });
  const uploadUrl = await deps.objects.createUploadUrl(incomingPath, { mimeType, maxBytes: MAX_EVIDENCE_BYTES });
  return { uploadId, uploadUrl, headers: { "content-type": mimeType, "x-goog-content-length-range": `0,${MAX_EVIDENCE_BYTES}` } };
}

/** Inspects the stored bytes after the browser has sent them. */
export async function completeEvidenceUpload(
  deps: EvidenceDeps, buyerId: string, uploadId: string, scan?: (file: { bytes: Buffer; sha256: string }) => Promise<ScanStatus>,
): Promise<UploadOutcome> {
  const upload = await deps.store.get(`paymentEvidence/${uploadId}`);
  if (!upload || upload.buyerId !== buyerId) throw new AppError("NOT_FOUND", "Upload not found.");
  const settled = async (): Promise<UploadOutcome> => {
    const current = await deps.store.get(`paymentEvidence/${uploadId}`);
    return current?.status === "rejected"
      ? { accepted: false, reason: (current.rejectionReason as string | null) ?? "This file was not accepted." }
      : { accepted: true, scanStatus: (current?.scanStatus ?? "pending") as ScanStatus };
  };
  if (upload.status !== "awaiting") return settled();
  return processUpload({
    bucket: deps.objects, id: uploadId, incomingPath: upload.incomingPath as string, sizeBytes: upload.sizeBytes as number, mimeType: upload.mimeType as string,
    contentProblem: (bytes, type) => evidenceContentProblem(bytes, type as EvidenceMimeType), scan,
    record: (result) =>
      deps.store.transaction(async (tx) => {
        const current = await tx.get(`paymentEvidence/${uploadId}`);
        if (!current || current.status !== "awaiting") return false;
        tx.update(`paymentEvidence/${uploadId}`, {
          status: result.accepted ? "verified" : "rejected", storagePath: result.accepted ? (result.storagePath ?? null) : null, sha256: result.sha256,
          scanStatus: result.scanStatus, rejectionReason: result.reason?.slice(0, 500) ?? null,
        });
        return true;
      }),
    settled,
  });
}

/**
 * Checks a screenshot may be attached to a payment for this order. Read-only: the caller
 * then calls `useEvidence` in the same transaction, after all its reads.
 */
export function evidenceProblemFor(upload: Doc | null, buyerId: string, orderId: string, now: number): string | null {
  if (!upload || upload.buyerId !== buyerId || upload.orderId !== orderId || upload.status !== "verified" || ms(upload.expiresAt) <= now) {
    return "Attach the screenshot again";
  }
  return null;
}

/** Screenshot details for the administrator's payment page, and how often the same file reappears. */
export async function getEvidenceDetails(store: Store, paymentId: string) {
  const own = (await store.query({ collection: "paymentEvidence", where: [["paymentId", paymentId]], limit: 1 }))[0];
  if (!own?.data.sha256) return null;
  const same = await store.query({ collection: "paymentEvidence", where: [["sha256", own.data.sha256 as string], ["status", "used"]], limit: 100 });
  return {
    mimeType: own.data.mimeType as string,
    reusedElsewhere: same.filter((u) => u.data.paymentId !== paymentId).length,
  };
}
