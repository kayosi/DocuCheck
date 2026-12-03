// Chat attachment rules shared by the browser and the server. The database and
// the storage bucket apply the same limits.

export const CHAT_BUCKET = "chat";
export const MAX_CHAT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_CHAT_MESSAGE = 2000;

export type ChatMimeType =
  | "application/pdf"
  | "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  | "image/png"
  | "image/jpeg";

const TYPES: Record<string, ChatMimeType> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
};

export const CHAT_ACCEPT = ".pdf,.docx,.png,.jpg,.jpeg";

export function chatTypeFor(filename: string): ChatMimeType | null {
  const extension = /\.([a-z]+)$/i.exec(filename.trim())?.[1]?.toLowerCase();
  return extension && Object.hasOwn(TYPES, extension) ? TYPES[extension]! : null;
}

export function chatFileProblem(name: string, size: number): string | null {
  if (!chatTypeFor(name)) return "Attach a PDF, Word (.docx), PNG or JPEG file.";
  if (size === 0) return "That file is empty.";
  if (size > MAX_CHAT_FILE_BYTES) return "The file must be 10 MB or smaller.";
  return null;
}

/** Shown to both sides above every conversation. */
export const CHAT_NOTICE =
  "Names and contact details stay private. Phone numbers, email addresses and links are blocked. Administrators may read this conversation to settle a dispute.";
