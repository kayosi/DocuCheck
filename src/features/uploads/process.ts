import "server-only";

import { createHash } from "node:crypto";

import { getMalwareScanner, runScan, type ScanStatus } from "@/features/documents/scanner";
import { AppError } from "@/lib/errors";

import type { ObjectStore } from "@/lib/object-store";

export type UploadOutcome =
  | { accepted: true; scanStatus: ScanStatus }
  | { accepted: false; reason: string };

export type Recorded = {
  accepted: boolean;
  sha256: string;
  scanStatus: ScanStatus;
  storagePath?: string;
  reason?: string;
};

/**
 * Shared by every upload that goes through private storage: moves the file out
 * of reach of its upload URL, judges the stored bytes (never what the browser
 * said), scans them and records the result. `record` returns false when another
 * request recorded this upload first, and `settled` then reports that result.
 */
export async function processUpload(options: {
  bucket: Pick<ObjectStore, "claimUpload" | "removeFile">;
  id: string;
  incomingPath: string;
  sizeBytes: number;
  mimeType: string;
  contentProblem: (bytes: Buffer, mimeType: string) => string | null;
  /** Defaults to the configured scanner. */
  scan?: (file: { bytes: Buffer; sha256: string }) => Promise<ScanStatus>;
  record: (result: Recorded) => Promise<boolean>;
  settled: () => Promise<UploadOutcome>;
}): Promise<UploadOutcome> {
  const path = `vault/${options.id}`;
  const bytes = await options.bucket.claimUpload(options.incomingPath, path);
  if (!bytes) throw new AppError("CONFLICT", "The file did not arrive. Upload it again.");

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  let reason =
    bytes.length === options.sizeBytes
      ? options.contentProblem(bytes, options.mimeType)
      : "The file changed or was cut short during upload. Try again.";
  let scanStatus: ScanStatus = "pending";
  if (!reason) {
    scanStatus = options.scan
      ? await options.scan({ bytes, sha256 })
      : await runScan(getMalwareScanner(), { bytes, sha256 });
    if (scanStatus === "infected") {
      reason = "This file failed the security scan and was not accepted.";
    }
  }

  const recorded = await options.record({
    accepted: !reason,
    sha256,
    scanStatus,
    storagePath: reason ? undefined : path,
    reason: reason ?? undefined,
  });
  if (!recorded) return options.settled();
  if (reason) {
    await options.bucket.removeFile(path);
    return { accepted: false, reason };
  }
  return { accepted: true, scanStatus };
}
