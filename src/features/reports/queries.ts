import "server-only";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** What the checker has uploaded and delivered for a job they hold. */
export async function listReportFiles(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list report files",
    await supabase.rpc("seller_report_files", { p_order_id: orderId }),
  );
}

/** The buyer's delivered reports, only once the order is delivered and clean. */
export async function listBuyerReports(orderId: string) {
  const supabase = await createSupabaseServerClient();
  return unwrap(
    "list buyer reports",
    await supabase.rpc("buyer_order_reports", { p_order_id: orderId }),
  );
}
