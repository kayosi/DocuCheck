import { backend } from "@/lib/backend";
import { requireRole } from "@/features/auth/session";
import { fileNotFound, sendDocument } from "@/features/documents/download";
import { orderReference } from "@/features/orders/status";
import { listBuyerReports } from "@/features/reports/queries";
import { REPORT_BUCKET, REPORT_KIND_LABEL } from "@/features/reports/rules";
import { uuidSchema } from "@/lib/validation";

/**
 * A delivered report of the buyer's own order. The database returns it only
 * for their order, once delivered and clean. The link it redirects to expires
 * in a minute.
 */
export async function GET(
  _: Request,
  context: RouteContext<"/buyer/orders/[orderId]/reports/[reportId]">,
) {
  const viewer = await requireRole("buyer");
  const { orderId, reportId } = await context.params;
  if (!uuidSchema.safeParse(orderId).success || !uuidSchema.safeParse(reportId).success) {
    return fileNotFound();
  }
  if (backend() === "firebase") {
    const [{ reportForDownload }, { reportDeps }] = await Promise.all([
      import("@/features/orders-firebase/reports"),
      import("@/features/orders-firebase/runtime"),
    ]);
    return sendDocument(() => reportForDownload(reportDeps(), { uid: viewer.id, role: "buyer" }, orderId, reportId));
  }
  return sendDocument(async () => {
    const reports = await listBuyerReports(orderId);
    const report = reports.find((item) => item.report_id === reportId);
    if (!report) return null;
    const extension = report.mime_type === "application/pdf" ? "pdf" : report.mime_type === "image/png" ? "png" : "jpg";
    return {
      storagePath: report.storage_path,
      name: `${orderReference(report.order_number)}-${REPORT_KIND_LABEL[report.kind].toLowerCase().replace(/\s+/g, "-")}.${extension}`,
      infected: false,
    };
  }, REPORT_BUCKET);
}
