// Upload rules shared by the browser (early warnings) and the server (enforced).
// The database and the storage bucket apply the same limits.

export const DOCUMENT_BUCKET = "documents";
export const MAX_DOCUMENT_BYTES = 25 * 1024 * 1024;

export const DOCUMENT_TYPES = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export type DocumentMimeType = (typeof DOCUMENT_TYPES)[keyof typeof DOCUMENT_TYPES];

/** For a file input's `accept` attribute. */
export const DOCUMENT_ACCEPT = [".pdf", ".docx", ...Object.values(DOCUMENT_TYPES)].join(",");

export function documentTypeFor(filename: string): DocumentMimeType | null {
  const extension = /\.([a-z]+)$/i.exec(filename.trim())?.[1]?.toLowerCase();
  return extension === "pdf" || extension === "docx" ? DOCUMENT_TYPES[extension] : null;
}

const MAX_FILENAME = 200;

/**
 * Removes path separators, control characters and invisible direction marks
 * (which can disguise an extension), keeping the extension when shortening.
 */
export function cleanFilename(raw: string): string {
  const name = raw
    .normalize("NFC")
    .replace(/[/\\]+/g, "_")
    .replace(/[\p{Cc}\p{Cf}]+/gu, "")
    .trim();
  const characters = Array.from(name);
  if (characters.length <= MAX_FILENAME) return name;
  const extension = /\.[A-Za-z]{1,5}$/.exec(name)?.[0] ?? "";
  return characters.slice(0, MAX_FILENAME - extension.length).join("") + extension;
}

/** Why a file cannot be uploaded, or null if it may be. */
export function fileProblem(name: string, size: number): string | null {
  if (!documentTypeFor(name)) return "Choose a PDF or Word (.docx) file.";
  if (size === 0) return "That file is empty.";
  if (size > MAX_DOCUMENT_BYTES) return "The file must be 25 MB or smaller.";
  return null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** A download name made only of characters every browser and header accepts. */
export function downloadName(reference: string, filename: string): string {
  const safe = filename
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+/, "");
  return `${reference}-${safe || "document"}`;
}
