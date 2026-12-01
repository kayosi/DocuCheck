import { requireRole } from "@/features/auth/session";
import { listJobDocuments } from "@/features/booking/queries";
import { fileNotFound, sendDocument } from "@/features/documents/download";
import { DOCUMENT_TYPES } from "@/features/documents/rules";
import { orderReference } from "@/features/orders/status";
import { uuidSchema } from "@/lib/validation";

/**
 * The document of a job the checker holds. The database returns it only while
 * they are approved, unsuspended, on time and the file has passed scanning.
 */
export async function GET(
  _: Request,
  context: RouteContext<"/seller/jobs/[orderId]/documents/[documentId]">,
) {
  await requireRole("seller");
  const { orderId, documentId } = await context.params;
  if (!uuidSchema.safeParse(orderId).success || !uuidSchema.safeParse(documentId).success) {
    return fileNotFound();
  }

  return sendDocument(async () => {
    const documents = await listJobDocuments(orderId);
    const document = documents.find((file) => file.document_id === documentId);
    if (!document) return null;
    const extension = document.mime_type === DOCUMENT_TYPES.pdf ? "pdf" : "docx";
    return {
      storagePath: document.storage_path,
      // Named by order: the checker is never given the buyer's file name.
      name: `${orderReference(document.order_number)}.${extension}`,
      infected: false,
    };
  });
}
