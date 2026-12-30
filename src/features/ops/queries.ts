import "server-only";

import { z } from "zod";

import { requireRole } from "@/features/auth/session";
import { backend } from "@/lib/backend";
import { unwrap } from "@/lib/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";

async function fbStore() {
  const [views, runtime] = await Promise.all([import("../orders-firebase/earnings-ops"), import("../orders-firebase/runtime")]);
  await requireRole("admin");
  return { views, store: runtime.orderDeps().store };
}

export async function listSalesByDay(days: number) {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.adminSalesReport(store, days, new Date())) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("sales report", await supabase.rpc("admin_sales_report", { p_days: days }));
}

export async function listSellerPerformance() {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.adminSellerPerformance(store, new Date())) as never;
  }
  const supabase = await createSupabaseServerClient();
  return unwrap("seller performance", await supabase.rpc("admin_seller_performance"));
}

export async function listLateJobs() {
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return (await views.adminLateJobs(store, new Date())) as never;
  }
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
  if (backend() === "firebase") {
    const { views, store } = await fbStore();
    return healthSchema.parse(await views.adminSystemHealth(store, new Date()));
  }
  const supabase = await createSupabaseServerClient();
  const raw = unwrap("system health", await supabase.rpc("admin_system_health"));
  return healthSchema.parse(raw);
}
