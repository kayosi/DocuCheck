import "server-only";

import { createHash } from "node:crypto";

import { getMalwareScanner, runScan } from "@/features/documents/scanner";
import type { UploadTicket } from "@/features/documents/upload";
import { AppError, unwrap } from "@/lib/errors";
import { privateBucket } from "@/lib/storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { evidenceContentProblem } from "./evidence-inspect";
import { EVIDENCE_BUCKET, type EvidenceMimeType } from "./rules";

export const evidenceStorage = privateBucket(EVIDENCE_BUCKET);

export type EvidenceOutcome = { accepted: true } | { accepted: false; reason: string };

export async function startEvidenceUpload(file: {
  orderId: string;
  size: number;
  type: EvidenceMimeType;
}): Promise<UploadTicket> {
  // The buyer's own session: the database checks that the order is theirs.
  const supabase = await createSupabaseServerClient();
  const rows = unwrap(
    "register evidence upload",
    await supabase.rpc("register_evidence_upload", {
      p_order_id: file.orderId,
      p_mime_type: file.type,
      p_size_bytes: file.size,
    }),
  );
  const row = rows[0];
  if (!row) throw new AppError("INTERNAL", undefined, { cause: new Error("No upload row") });
  return {
    uploadId: row.upload_id,
    uploadUrl: await evidenceStorage.createUploadUrl(row.incoming_path),
  };
}

/** Inspects the stored bytes after the browser has sent them. */
export async function completeEvidenceUpload(
  buyerId: string,
  uploadId: string,
): Promise<EvidenceOutcome> {
  const upload = await findUpload(buyerId, uploadId);
  if (upload.status !== "awaiting") return settled(upload);

  const path = `vault/${upload.id}`;
  const bytes = await evidenceStorage.claimUpload(upload.incoming_path, path);
  if (!bytes) throw new AppError("CONFLICT", "The file did not arrive. Upload it again.");

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const type = upload.mime_type as EvidenceMimeType;
  let reason =
    bytes.length === upload.size_bytes
      ? evidenceContentProblem(bytes, type)
      : "The file changed or was cut short during upload. Try again.";
  if (!reason && (await runScan(getMalwareScanner(), { bytes, sha256 })) === "infected") {
    reason = "This file failed the security scan and was not accepted.";
  }

  const recorded = await createSupabaseAdminClient().rpc("record_evidence_inspection", {
    p_upload_id: upload.id,
    p_accepted: !reason,
    p_sha256: sha256,
    p_storage_path: reason ? undefined : path,
    p_reason: reason ?? undefined,
  });
  // Another request for the same upload got there first: report its result.
  if (recorded.error?.code === "DC409") return settled(await findUpload(buyerId, uploadId));
  unwrap("record evidence inspection", recorded);

  if (reason) {
    await evidenceStorage.removeFile(path);
    return { accepted: false, reason };
  }
  return { accepted: true };
}

async function findUpload(buyerId: string, uploadId: string) {
  const supabase = await createSupabaseServerClient();
  const upload = unwrap(
    "load evidence upload",
    await supabase
      .from("payment_evidence_uploads")
      .select("id, status, incoming_path, mime_type, size_bytes, rejection_reason")
      .eq("id", uploadId)
      .eq("buyer_id", buyerId)
      .maybeSingle(),
  );
  if (!upload) throw new AppError("NOT_FOUND", "Upload not found.");
  return upload;
}

function settled(upload: Awaited<ReturnType<typeof findUpload>>): EvidenceOutcome {
  return upload.status === "rejected"
    ? { accepted: false, reason: upload.rejection_reason ?? "This file was not accepted." }
    : { accepted: true };
}
