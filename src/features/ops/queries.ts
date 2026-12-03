import "server-only";

import { z } from "zod";

import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function listSalesByDay(days: number) {
  const supabase = await createSupabaseServerClient();
  return unwrap("sales report", await supabase.rpc("admin_sales_report", { p_days: days }));
}

export async function listSellerPerformance() {
  const supabase = await createSupabaseServerClient();
  return unwrap("seller performance", await supabase.rpc("admin_seller_performance"));
}

export async function listLateJobs() {
  const supabase = await createSupabaseServerClient();
  return unwrap("late jobs", await supabase.rpc("admin_late_jobs"));
}

const healthSchema = z.object({
  jobs: z.array(
    z.object({
      job: z.string(),
      ran_at: z.string().nullable(),
      failures: z.number(),
      stale: z.boolean(),
    }),
  ),
  failed_runs: z.array(
    z.object({ job: z.string(), finished_at: z.string(), error: z.string().nullable() }),
  ),
  queued_email: z.number(),
  queued_telegram: z.number(),
  failed_messages_24h: z.number(),
  oldest_queued_minutes: z.number(),
  open_system_cases: z.number(),
  documents_awaiting_scan: z.number(),
  payments_needing_decision: z.number(),
  booking_open: z.boolean().nullable(),
});
export type SystemHealth = z.infer<typeof healthSchema>;

export async function getSystemHealth(): Promise<SystemHealth> {
  const supabase = await createSupabaseServerClient();
  const raw = unwrap("system health", await supabase.rpc("admin_system_health"));
  return healthSchema.parse(raw);
}
