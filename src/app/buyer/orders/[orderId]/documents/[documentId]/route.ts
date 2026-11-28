import { requireRole } from "@/features/auth/session";
import { findBuyerDocument } from "@/features/documents/queries";
import { downloadName } from "@/features/documents/rules";
import { createDownloadUrl } from "@/features/documents/storage";
import { orderReference } from "@/features/orders/status";
import { AppError, publicMessageFor } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { uuidSchema } from "@/lib/validation";

const PRIVATE = { "cache-control": "private, no-store", "referrer-policy": "no-referrer" };

const refuse = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" },
  });

/**
 * Checks ownership on every request, then redirects to a link that expires in
 * a minute. No permanent file address is ever given out.
 */
export async function GET(
  _: Request,
  context: RouteContext<"/buyer/orders/[orderId]/documents/[documentId]">,
) {
  const viewer = await requireRole("buyer");
  const { orderId, documentId } = await context.params;
  // The same answer for a bad address and someone else's file.
  const missing = () => refuse(404, "File not found.");
  if (!uuidSchema.safeParse(orderId).success || !uuidSchema.safeParse(documentId).success) {
    return missing();
  }

  try {
    const document = await findBuyerDocument(viewer.id, orderId, documentId);
    if (!document) return missing();
    if (document.scan_status === "infected") {
      return refuse(403, "This file failed the security scan and cannot be downloaded.");
    }
    const url = await createDownloadUrl(
      document.storage_path,
      downloadName(orderReference(document.orders.order_number), document.original_filename),
    );
    return new Response(null, { status: 303, headers: { ...PRIVATE, location: url } });
  } catch (error) {
    logger.error("Document download failed", { error });
    const status = error instanceof AppError && error.code === "UNAVAILABLE" ? 503 : 500;
    return refuse(status, publicMessageFor(error));
  }
}
