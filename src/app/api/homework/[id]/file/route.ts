import { getViewer } from "@/features/auth/session";
import { fileNotFound, sendDocument } from "@/features/documents/download";
import { adminHomeworkFile } from "@/features/homework/queries";
import { HOMEWORK_BUCKET } from "@/features/homework/rules";
import { backend } from "@/lib/backend";
import { uuidSchema } from "@/lib/validation";

/**
 * The file on a homework request. Only administrators may open it; the database
 * refuses anyone else. The link it redirects to expires in a minute.
 */
export async function GET(_: Request, context: RouteContext<"/api/homework/[id]/file">) {
  const viewer = await getViewer();
  const { id } = await context.params;
  if (viewer?.role !== "admin" || viewer.status !== "active") return fileNotFound();
  if (!uuidSchema.safeParse(id).success) return fileNotFound();
  return sendDocument(async () => {
    const file = await adminHomeworkFile(id);
    return file?.storage_path
      ? {
          storagePath: file.storage_path,
          name: file.original_filename,
          infected: file.scan_status === "infected",
        }
      : null;
  }, backend() === "firebase" ? undefined : HOMEWORK_BUCKET);
}
