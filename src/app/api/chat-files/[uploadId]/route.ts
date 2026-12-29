import { getViewer } from "@/features/auth/session";
import { findChatAttachment } from "@/features/chat/queries";
import { CHAT_BUCKET } from "@/features/chat/rules";
import { backend } from "@/lib/backend";
import { fileNotFound, sendDocument } from "@/features/documents/download";
import { uuidSchema } from "@/lib/validation";

/**
 * A file attached in an order chat. The database returns it only to the buyer
 * or checker of that order, and only once it has passed scanning (or to its own
 * sender). The link it redirects to expires in a minute.
 */
export async function GET(_: Request, context: RouteContext<"/api/chat-files/[uploadId]">) {
  const viewer = await getViewer();
  const { uploadId } = await context.params;
  if (!viewer || !uuidSchema.safeParse(uploadId).success) return fileNotFound();
  return sendDocument(async () => {
    const file = await findChatAttachment(uploadId);
    return file
      ? { storagePath: file.storage_path, name: file.original_filename, infected: false }
      : null;
  }, backend() === "firebase" ? undefined : CHAT_BUCKET);
}
