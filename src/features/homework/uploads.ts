import "server-only";

import type { UploadTicket } from "@/features/documents/upload";
import { contentProblem } from "@/features/uploads/content";
import { processUpload, type UploadOutcome } from "@/features/uploads/process";
import { AppError, unwrap } from "@/lib/errors";
import { privateBucket } from "@/lib/storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { HOMEWORK_BUCKET } from "./rules";

export const homeworkBucket = privateBucket(HOMEWORK_BUCKET);

export async function startHomeworkUpload(file: {
  name: string;
  size: number;
  type: string;
}): Promise<UploadTicket> {
  // The user's own session: the database checks they are a buyer.
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "register homework upload",
    await supabase.rpc("register_homework_upload", {
      p_filename: file.name,
      p_mime_type: file.type,
      p_size_bytes: file.size,
    }),
  );
  const row = rows[0];
  if (!row) throw new AppError("INTERNAL", undefined, { cause: new Error("No upload row") });
  return {
    uploadId: row.upload_id,
    uploadUrl: await homeworkBucket.createUploadUrl(row.incoming_path),
  };
}

export async function completeHomeworkUpload(
  userId: string,
  uploadId: string,
): Promise<UploadOutcome> {
  const upload = await findUpload(userId, uploadId);
  if (upload.status !== "awaiting") return settled(upload);
  return processUpload({
    bucket: homeworkBucket,
    id: upload.id,
    incomingPath: upload.incoming_path,
    sizeBytes: upload.size_bytes,
    mimeType: upload.mime_type,
    contentProblem,
    record: async (result) => {
      const recorded = await createSupabaseAdminClient().rpc("record_homework_inspection", {
        p_upload_id: upload.id,
        p_accepted: result.accepted,
        p_sha256: result.sha256,
        p_scan_status: result.scanStatus,
        p_storage_path: result.storagePath,
        p_reason: result.reason,
      });
      if (recorded.error?.code === "DC409") return false;
      unwrap("record homework inspection", recorded);
      return true;
    },
    settled: async () => settled(await findUpload(userId, uploadId)),
  });
}

async function findUpload(userId: string, uploadId: string) {
  const upload = unwrap(
    "load homework upload",
    await createSupabaseAdminClient()
      .from("homework_uploads")
      .select("id, status, incoming_path, mime_type, size_bytes, rejection_reason, scan_status")
      .eq("id", uploadId)
      .eq("uploader_id", userId)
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
