import "server-only";

import { requireRole } from "@/features/auth/session";

/** What the checker has uploaded and delivered for a job they hold. */
export async function listReportFiles(orderId: string): Promise<{ delivered_at: string; filename: string; kind: import("@/lib/db-types").Database["public"]["Enums"]["report_kind"]; rejection_reason: string; scan_status: import("@/lib/db-types").Database["public"]["Enums"]["scan_status"]; size_bytes: number; status: import("@/lib/db-types").Database["public"]["Enums"]["upload_status"]; submitted_at: string; upload_id: string; uploaded_at: string; version: number; }[]> {
  const [{ sellerReportFiles }, { orderDeps }] = await Promise.all([import("../orders-firebase/reports"), import("../orders-firebase/runtime")]);
  return (await sellerReportFiles(orderDeps().store, (await requireRole("seller")).id, orderId)) as never;
}

/** The buyer's delivered reports, only once the order is delivered and clean. */
export async function listBuyerReports(orderId: string): Promise<{ delivered_at: string; kind: import("@/lib/db-types").Database["public"]["Enums"]["report_kind"]; mime_type: string; order_number: number; report_id: string; size_bytes: number; storage_path: string; version: number; }[]> {
  const [{ buyerOrderReports }, { orderDeps }] = await Promise.all([import("../orders-firebase/reports"), import("../orders-firebase/runtime")]);
  return (await buyerOrderReports(orderDeps().store, (await requireRole("buyer")).id, orderId)) as never;
}
