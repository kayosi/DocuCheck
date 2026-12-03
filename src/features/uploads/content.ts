import { inspectDocument } from "@/features/documents/inspect";
import { DOCUMENT_TYPES, type DocumentMimeType } from "@/features/documents/rules";
import { evidenceContentProblem } from "@/features/payments/evidence-inspect";
import type { EvidenceMimeType } from "@/features/payments/rules";

/** Why a stored file is not what its type says, or null. Not malware scanning. */
export function contentProblem(bytes: Buffer, mimeType: string): string | null {
  if (mimeType === DOCUMENT_TYPES.docx) {
    const result = inspectDocument(bytes, mimeType as DocumentMimeType);
    return result.ok ? null : result.reason;
  }
  if (mimeType === "application/pdf" || mimeType === "image/png" || mimeType === "image/jpeg") {
    return evidenceContentProblem(bytes, mimeType as EvidenceMimeType);
  }
  return "This type of file is not accepted.";
}
