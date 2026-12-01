import { requireRole } from "@/features/auth/session";
import { findOrderDocument } from "@/features/booking/queries";
import { fileNotFound, sendDocument } from "@/features/documents/download";
import { downloadName } from "@/features/documents/rules";
import { orderReference } from "@/features/orders/status";
import { uuidSchema } from "@/lib/validation";

/** Any order's document, so the administrator can scan it or settle a dispute. */
export async function GET(
  _: Request,
  context: RouteContext<"/admin/orders/[orderId]/documents/[documentId]">,
) {
  await requireRole("admin");
  const { orderId, documentId } = await context.params;
  if (!uuidSchema.safeParse(orderId).success || !uuidSchema.safeParse(documentId).success) {
    return fileNotFound();
  }

  return sendDocument(async () => {
    const document = await findOrderDocument(orderId, documentId);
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
