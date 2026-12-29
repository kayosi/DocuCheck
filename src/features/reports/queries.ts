import "server-only";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** What the checker has uploaded and delivered for a job they hold. */
export async function listReportFiles(orderId: string) {
  if (backend() === "firebase") {
    const [{ sellerReportFiles }, { orderDeps }] = await Promise.all([import("../orders-firebase/reports"), import("../orders-firebase/runtime")]);
    return (await sellerReportFiles(orderDeps().store, (await requireRole("seller")).id, orderId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list report files",
    await supabase.rpc("seller_report_files", { p_order_id: orderId }),
  );
}

/** The buyer's delivered reports, only once the order is delivered and clean. */
export async function listBuyerReports(orderId: string) {
  if (backend() === "firebase") {
    const [{ buyerOrderReports }, { orderDeps }] = await Promise.all([import("../orders-firebase/reports"), import("../orders-firebase/runtime")]);
    return (await buyerOrderReports(orderDeps().store, (await requireRole("buyer")).id, orderId)) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list buyer reports",
    await supabase.rpc("buyer_order_reports", { p_order_id: orderId }),
  );
}
