// Payment rules shared by the browser (early warnings) and the server. The
// database applies the same limits and is the one that counts.

export const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9._:-]{4,128}$/;

export const EVIDENCE_BUCKET = "payment-evidence";
export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;

export const EVIDENCE_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  pdf: "application/pdf",
} as const;

export type EvidenceMimeType = (typeof EVIDENCE_TYPES)[keyof typeof EVIDENCE_TYPES];

export const EVIDENCE_ACCEPT = ".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf";

export function evidenceTypeFor(filename: string): EvidenceMimeType | null {
  const extension = /\.([a-z]+)$/i.exec(filename.trim())?.[1]?.toLowerCase();
  return extension && Object.hasOwn(EVIDENCE_TYPES, extension)
    ? EVIDENCE_TYPES[extension as keyof typeof EVIDENCE_TYPES]
    : null;
}

export function evidenceProblem(name: string, size: number): string | null {
  if (!evidenceTypeFor(name)) return "Choose a PNG, JPEG or PDF file.";
  if (size === 0) return "That file is empty.";
  if (size > MAX_EVIDENCE_BYTES) return "The file must be 10 MB or smaller.";
  return null;
}

export const REFUND_METHODS = {
  mpesa: "M-Pesa",
  binance: "Binance",
  bank: "Bank transfer",
  cash: "Cash",
  other: "Other",
} as const;
export type RefundMethod = keyof typeof REFUND_METHODS;
