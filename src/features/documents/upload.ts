import "server-only";

import { createHash } from "node:crypto";

import { AppError, unwrap } from "@/lib/errors";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { inspectDocument } from "./inspect";
import { documentTypeFor, MAX_DOCUMENT_BYTES, type DocumentMimeType } from "./rules";
import { getMalwareScanner, runScan, type ScanStatus } from "./scanner";
import { claimUpload, createUploadUrl, removeFile } from "./storage";

export type UploadTicket = {
  uploadId: string;
  uploadUrl: string;
  /** Cloud Storage uploads: headers the browser must send with the raw file. */
  headers?: Record<string, string>;
};

export type UploadOutcome =
  | { accepted: true; scanStatus: ScanStatus }
  | { accepted: false; reason: string };

/** Records who is uploading what, and returns where the browser may send it. */
export async function startUpload(file: {
  name: string;
  size: number;
  type: DocumentMimeType;
}): Promise<UploadTicket> {
  // The user's own session: the database takes the owner from it.
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "register upload",
    await supabase.rpc("register_upload", {
      p_filename: file.name,
      p_mime_type: file.type,
      p_size_bytes: file.size,
    }),
  );
  const row = rows[0];
  if (!row) throw new AppError("INTERNAL", undefined, { cause: new Error("No upload row") });
  return { uploadId: row.upload_id, uploadUrl: await createUploadUrl(row.incoming_path) };
}

/**
 * Inspects a file after the browser has sent it. The server judges the stored
 * bytes; nothing the browser says about the file is trusted.
 */
export async function completeUpload(
  buyerId: string,
  uploadId: string,
): Promise<UploadOutcome> {
  const upload = await findUpload(buyerId, uploadId);
  if (upload.status !== "awaiting") return settled(upload);

  const path = `vault/${upload.id}`;
  const bytes = await claimUpload(upload.incoming_path, path);
  if (!bytes) {
    throw new AppError("CONFLICT", "The file did not arrive. Upload it again.");
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const type = documentTypeFor(upload.original_filename);
  let reason: string | null = null;
  if (bytes.length !== upload.size_bytes || bytes.length > MAX_DOCUMENT_BYTES) {
    reason = "The file changed or was cut short during upload. Try again.";
  } else if (!type || type !== upload.mime_type) {
    reason = "Choose a PDF or Word (.docx) file.";
  } else {
    const inspection = inspectDocument(bytes, type);
    if (!inspection.ok) reason = inspection.reason;
  }

  let scanStatus: ScanStatus = "pending";
  if (!reason) {
    scanStatus = await runScan(getMalwareScanner(), { bytes, sha256 });
    if (scanStatus === "infected") {
      reason = "This file failed the security scan and was not accepted.";
    }
  }

  const recorded = await createSupabaseAdminClient().rpc("record_upload_inspection", {
    p_upload_id: upload.id,
    p_accepted: !reason,
    p_sha256: sha256,
    p_scan_status: scanStatus,
    p_storage_path: reason ? undefined : path,
    p_reason: reason ?? undefined,
  });
  // Another request for the same upload got there first: report its result.
  if (recorded.error?.code === "DC409") return settled(await findUpload(buyerId, uploadId));
  unwrap("record upload inspection", recorded);

  if (reason) {
    await removeFile(path);
    return { accepted: false, reason };
  }
  return { accepted: true, scanStatus };
}

/** Only the owner's uploads are found, by filter and by row level security. */
async function findUpload(buyerId: string, uploadId: string) {
  const supabase = await createSupabaseServerClient();
  const upload = unwrap(
    "load upload",
    await supabase
      .from("document_uploads")
      .select(
        `id, status, incoming_path, original_filename, mime_type, size_bytes,
         scan_status, rejection_reason`,
      )
      .eq("id", uploadId)
      .eq("buyer_id", buyerId)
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
