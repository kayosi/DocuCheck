import { inspectDocument } from "@/features/documents/inspect";

import type { EvidenceMimeType } from "./rules";

// Checks that a screenshot really is the kind of file its name claims. This is
// validation, not malware scanning.

const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_END = Buffer.from("IEND", "latin1");
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);
const JPEG_END = Buffer.from([0xff, 0xd9]);

/** Why the file is not acceptable, or null if it is. */
export function evidenceContentProblem(bytes: Buffer, type: EvidenceMimeType): string | null {
  if (type === "image/png") {
    return bytes.subarray(0, 8).equals(PNG_START) && bytes.includes(PNG_END)
      ? null
      : "This is not a complete PNG image.";
  }
  if (type === "image/jpeg") {
    // Some phones add data after the end marker, so it need not be last.
    return bytes.subarray(0, 3).equals(JPEG_START) && bytes.includes(JPEG_END, 3)
      ? null
      : "This is not a complete JPEG image.";
  }
  const result = inspectDocument(bytes, "application/pdf");
  return result.ok ? null : result.reason;
}
