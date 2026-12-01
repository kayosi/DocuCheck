import { requireRole } from "@/features/auth/session";
import { fileNotFound, sendDocument } from "@/features/documents/download";
import { findBuyerDocument } from "@/features/documents/queries";
import { downloadName } from "@/features/documents/rules";
import { orderReference } from "@/features/orders/status";
import { uuidSchema } from "@/lib/validation";

/** A buyer's own document. Ownership is checked on every request. */
export async function GET(
  _: Request,
  context: RouteContext<"/buyer/orders/[orderId]/documents/[documentId]">,
) {
  const viewer = await requireRole("buyer");
  const { orderId, documentId } = await context.params;
  if (!uuidSchema.safeParse(orderId).success || !uuidSchema.safeParse(documentId).success) {
    return fileNotFound();
  }

  return sendDocument(async () => {
    const document = await findBuyerDocument(viewer.id, orderId, documentId);
    return document
      ? {
          storagePath: document.storage_path,
          name: downloadName(
            orderReference(document.orders.order_number),
            document.original_filename,
          ),
          infected: document.scan_status === "infected",
        }
      : null;
  });
}
