import { requireRole } from "@/features/auth/session";
import { fileNotFound,sendDocument } from "@/features/documents/download";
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
  const [{ reportForDownload }, { reportDeps }] = await Promise.all([
    import("@/features/orders-firebase/reports"),
    import("@/features/orders-firebase/runtime"),
  ]);
  return sendDocument(() => reportForDownload(reportDeps(), { uid: viewer.id, role: "buyer" }, orderId, reportId));
}
