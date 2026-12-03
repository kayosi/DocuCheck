import "server-only";

import { contentProblem } from "@/features/uploads/content";
import { processUpload, type UploadOutcome } from "@/features/uploads/process";
import type { UploadTicket } from "@/features/documents/upload";
import { AppError, unwrap } from "@/lib/errors";
import { privateBucket } from "@/lib/storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { REPORT_BUCKET, type ReportKind, type ReportMimeType } from "./rules";

const bucket = privateBucket(REPORT_BUCKET);

/** Records who is uploading what, and returns where the browser may send it. */
export async function startReportUpload(file: {
  orderId: string;
  kind: ReportKind;
  name: string;
  size: number;
  type: ReportMimeType;
}): Promise<UploadTicket> {
  // The checker's own session: the database checks the job is theirs and open.
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "register report upload",
    await supabase.rpc("register_report_upload", {
      p_order_id: file.orderId,
      p_kind: file.kind,
      p_filename: file.name,
      p_mime_type: file.type,
      p_size_bytes: file.size,
    }),
  );
  const row = rows[0];
  if (!row) throw new AppError("INTERNAL", undefined, { cause: new Error("No upload row") });
  return { uploadId: row.upload_id, uploadUrl: await bucket.createUploadUrl(row.incoming_path) };
}

/** Inspects the stored bytes after the browser has sent them. */
export async function completeReportUpload(
  sellerId: string,
  uploadId: string,
): Promise<UploadOutcome> {
  const upload = await findUpload(sellerId, uploadId);
  if (upload.status !== "awaiting") return settled(upload);
  return processUpload({
    bucket,
    id: upload.id,
    incomingPath: upload.incoming_path,
    sizeBytes: upload.size_bytes,
    mimeType: upload.mime_type,
    contentProblem,
    record: async (result) => {
      const recorded = await createSupabaseAdminClient().rpc("record_report_inspection", {
        p_upload_id: upload.id,
        p_accepted: result.accepted,
        p_sha256: result.sha256,
        p_scan_status: result.scanStatus,
        p_storage_path: result.storagePath,
        p_reason: result.reason,
      });
      if (recorded.error?.code === "DC409") return false;
      unwrap("record report inspection", recorded);
      return true;
    },
    settled: async () => settled(await findUpload(sellerId, uploadId)),
  });
}

// Upload rows are not readable by users, so the server looks the row up and
// matches it to the checker itself.
async function findUpload(sellerId: string, uploadId: string) {
  const upload = unwrap(
    "load report upload",
    await createSupabaseAdminClient()
      .from("report_uploads")
      .select("id, status, incoming_path, mime_type, size_bytes, rejection_reason, scan_status")
      .eq("id", uploadId)
      .eq("seller_id", sellerId)
      .maybeSingle(),
  );
  if (!upload) throw new AppError("NOT_FOUND", "Upload not found.");
  return upload;
}

function settled(upload: Awaited<ReturnType<typeof findUpload>>): UploadOutcome {
  return upload.status === "rejected"
    ? { accepted: false, reason: upload.rejection_reason ?? "This file was not accepted." }
    : { accepted: true, scanStatus: upload.scan_status };
}
