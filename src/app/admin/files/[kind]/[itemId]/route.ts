import { requireRole } from "@/features/auth/session";
import { findScanFile } from "@/features/chat/queries";
import { fileNotFound, sendDocument } from "@/features/documents/download";
import { backend } from "@/lib/backend";
import { uuidSchema } from "@/lib/validation";

const BUCKETS: Record<string, string> = { document: "documents", report: "reports", chat: "chat" };

/**
 * A file the administrator must scan or inspect. Each download is recorded in
 * the audit log by the database function.
 */
export async function GET(_: Request, context: RouteContext<"/admin/files/[kind]/[itemId]">) {
  await requireRole("admin");
  const { kind, itemId } = await context.params;
  if (!Object.hasOwn(BUCKETS, kind) || !uuidSchema.safeParse(itemId).success) {
    return fileNotFound();
  }
  return sendDocument(async () => {
    const file = await findScanFile(kind, itemId);
    return file
      ? { storagePath: file.storage_path, name: file.original_filename, infected: false }
      : null;
  }, backend() === "firebase" ? undefined : BUCKETS[kind]);
}
