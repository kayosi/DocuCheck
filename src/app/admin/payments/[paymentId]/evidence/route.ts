import { requireRole } from "@/features/auth/session";
import { getAdminPayment, getEvidenceDetails } from "@/features/finance/queries";
import { orderReference } from "@/features/orders/status";
import { AppError, publicMessageFor } from "@/lib/errors";
import { backend } from "@/lib/backend";
import { logger } from "@/lib/logger";
import { uuidSchema } from "@/lib/validation";

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "application/pdf": "pdf",
};

const PRIVATE = { "cache-control": "private, no-store", "referrer-policy": "no-referrer" };

const refuse = (status: number, message: string) =>
  new Response(message, {
    status,
    headers: { ...PRIVATE, "content-type": "text/plain; charset=utf-8" },
  });

/** A screenshot is downloaded, never displayed from this site, by a 60-second link. */
export async function GET(
  _: Request,
  context: RouteContext<"/admin/payments/[paymentId]/evidence">,
) {
  await requireRole("admin");
  const { paymentId } = await context.params;
  const missing = () => refuse(404, "File not found.");
  if (!uuidSchema.safeParse(paymentId).success) return missing();

  try {
    const payment = await getAdminPayment(paymentId);
    const path = payment?.evidence_storage_path;
    if (!payment?.orders || !path) return missing();
    const details = await getEvidenceDetails(paymentId);
    const extension = EXTENSIONS[details?.mimeType ?? ""] ?? "bin";
    const evidenceStorage =
      backend() === "firebase"
        ? (await import("@/lib/firebase/object-store")).cloudObjectStore()
        : (await import("@/features/payments/evidence")).evidenceStorage;
    const url = await evidenceStorage.createDownloadUrl(
      path,
      `${orderReference(payment.orders.order_number)}-payment-screenshot.${extension}`,
    );
    return new Response(null, { status: 303, headers: { ...PRIVATE, location: url } });
  } catch (error) {
    logger.error("Evidence download failed", { error });
    const status = error instanceof AppError && error.code === "UNAVAILABLE" ? 503 : 500;
    return refuse(status, publicMessageFor(error));
  }
}
